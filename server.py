import os
import json
import uuid
import hashlib
import datetime
import threading
import asyncio
import urllib.parse
from flask import Flask, request, jsonify, send_from_directory, abort
from werkzeug.utils import secure_filename
import websockets
import db

app = Flask(__name__)
app.config['MAX_CONTENT_LENGTH'] = 16 * 1024 * 1024  # 16MB max upload
UPLOAD_FOLDER = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'uploads')
os.makedirs(UPLOAD_FOLDER, exist_ok=True)
app.config['UPLOAD_FOLDER'] = UPLOAD_FOLDER
# In-memory sessions store: token -> user_id
sessions = {}
# Active WebSocket connections: user_id -> set of WebSocket connections
ws_connections = {}
# Thread safety lock for connections dict
ws_lock = threading.Lock()
# Event loop for the WebSocket server
ws_loop = None


# HELPER FUNCTIONS
def get_user_id_from_request():
    auth_header = request.headers.get('Authorization')
    if not auth_header or not auth_header.startswith('Bearer '):
        return None
    token = auth_header.split(' ')[1]
    return sessions.get(token)


def hash_password(password):
    return hashlib.sha256(password.encode('utf-8')).hexdigest()


def get_match_percentage(mood_1, mood_2):
    if not mood_1 or not mood_2 or mood_1 == 'none' or mood_2 == 'none':
        return 70

    matrix = {
        'happy': {
            'happy': 92, 'motivated': 88, 'relaxed': 76, 'sad': 60, 'lonely': 50, 'angry': 40
        },
        'sad': {
            'lonely': 90, 'relaxed': 70, 'happy': 65, 'motivated': 60, 'sad': 50, 'angry': 30
        },
        'angry': {
            'relaxed': 80, 'sad': 50, 'lonely': 40, 'happy': 30, 'angry': 20, 'motivated': 50
        },
        'motivated': {
            'motivated': 95, 'happy': 90, 'relaxed': 80, 'lonely': 60, 'sad': 50, 'angry': 30
        },
        'relaxed': {
            'relaxed': 95, 'happy': 90, 'motivated': 85, 'sad': 70, 'lonely': 60, 'angry': 50
        },
        'lonely': {
            'sad': 85, 'lonely': 80, 'relaxed': 70, 'happy': 60, 'motivated': 60, 'angry': 35
        }
    }

    m1 = mood_1.lower()
    m2 = mood_2.lower()
    return matrix.get(m1, {}).get(m2, 70)


# WS BROADCAST HELPERS (run from Flask thread)
def send_to_user(user_id, message_dict):
    if not ws_loop:
        return
    with ws_lock:
        sockets = ws_connections.get(user_id, set()).copy()
    if not sockets:
        return

    payload = json.dumps(message_dict)

    async def send_coro():
        for ws in sockets:
            try:
                await ws.send(payload)
            except Exception:
                pass

    asyncio.run_coroutine_threadsafe(send_coro(), ws_loop)


def broadcast_to_friends(user_id, message_dict):
    friends = db.get_friends(user_id)
    for f in friends:
        send_to_user(f['id'], message_dict)


# REST API - AUTHENTICATION
@app.route('/api/auth/register', methods=['POST'])
def register():
    data = request.json or {}
    username = data.get('username', '').strip()
    password = data.get('password', '').strip()
    display_name = data.get('display_name', '').strip()

    if not username or not password:
        return jsonify({'error': 'Username and password are required'}), 400

    if db.get_user_by_username(username):
        return jsonify({'error': 'Username already exists'}), 400

    password_hash = hash_password(password)
    user = db.create_user(username, password_hash, display_name)

    token = str(uuid.uuid4())
    sessions[token] = user['id']

    return jsonify({'token': token, 'user': user}), 201


@app.route('/api/auth/login', methods=['POST'])
def login():
    data = request.json or {}
    username = data.get('username', '').strip()
    password = data.get('password', '').strip()

    if not username or not password:
        return jsonify({'error': 'Username and password are required'}), 400

    user = db.get_user_by_username(username)
    if not user or user['password_hash'] != hash_password(password):
        return jsonify({'error': 'Invalid username or password'}), 401

    token = str(uuid.uuid4())
    sessions[token] = user['id']

    user_data = {k: v for k, v in user.items() if k != 'password_hash'}
    return jsonify({'token': token, 'user': user_data}), 200


@app.route('/api/auth/me', methods=['GET'])
def me():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401
    user = db.get_user_by_id(user_id)
    if not user:
        return jsonify({'error': 'User not found'}), 404
    return jsonify(user)


# REST API - USERS & PROFILES
@app.route('/api/users/profile/<profile_id>', methods=['GET'])
def get_profile(profile_id):
    current_user_id = get_user_id_from_request()
    if not current_user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    profile = db.get_user_by_id(profile_id)
    if not profile:
        return jsonify({'error': 'Profile not found'}), 404

    # Check friendship status
    status = db.get_friend_status(current_user_id, profile_id)

    # Add relationship flag
    profile['friend_status'] = status

    # If profile is private and they are not friends (and not self), hide bio/posts details if needed.
    # We will let the frontend render a "This profile is private" card.
    return jsonify(profile)


@app.route('/api/users/profile', methods=['PUT'])
def update_profile():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    data = request.json or {}
    display_name = data.get('display_name')
    bio = data.get('bio')
    is_private = data.get('is_private', False)

    user = db.update_user(user_id, display_name, bio, None, is_private)
    if not user:
        return jsonify({'error': 'User not found'}), 404

    # Broadcast profile update to friends
    broadcast_to_friends(user_id, {
        'type': 'profile_update',
        'userId': user_id,
        'displayName': user['display_name']
    })

    return jsonify(user)


@app.route('/api/users/mood', methods=['POST'])
def update_mood():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    data = request.json or {}
    mood = data.get('mood', 'none').strip().lower()

    user = db.update_user_mood(user_id, mood)
    if not user:
        return jsonify({'error': 'User not found'}), 404

    # Broadcast mood change to friends
    broadcast_to_friends(user_id, {
        'type': 'online_status',
        'userId': user_id,
        'status': 'online'  # just to force friend lists refresh
    })

    # Broadcast specific mood update event
    broadcast_event = {
        'type': 'mood_update',
        'userId': user_id,
        'mood': mood
    }
    broadcast_to_friends(user_id, broadcast_event)
    send_to_user(user_id, broadcast_event)  # notify self

    return jsonify(user)


@app.route('/api/users/avatar', methods=['POST'])
def upload_avatar():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    if 'avatar' not in request.files:
        return jsonify({'error': 'No file uploaded'}), 400

    file = request.files['avatar']
    if file.filename == '':
        return jsonify({'error': 'No selected file'}), 400

    if file:
        ext = file.filename.rsplit('.', 1)[1].lower() if '.' in file.filename else 'png'
        filename = f"avatar_{user_id}_{int(datetime.datetime.utcnow().timestamp())}.{ext}"
        filepath = os.path.join(app.config['UPLOAD_FOLDER'], filename)
        file.save(filepath)

        avatar_url = f"/uploads/{filename}"
        user = db.update_user(user_id, None, None, avatar_url, None)

        return jsonify(user)
    return jsonify({'error': 'Failed to save avatar'}), 500


@app.route('/api/users/match', methods=['GET'])
def get_matches():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    user = db.get_user_by_id(user_id)
    if not user:
        return jsonify({'error': 'User not found'}), 404

    current_mood = user.get('current_mood', 'none')
    all_users = db.get_all_users()

    matches = []
    for u in all_users:
        if u['id'] == user_id:
            continue

        status = db.get_friend_status(user_id, u['id'])
        u['friend_status'] = status

        target_mood = u.get('current_mood', 'none')
        percentage = get_match_percentage(current_mood, target_mood)

        matches.append({
            'user': u,
            'match_percentage': percentage
        })

    matches.sort(key=lambda x: x['match_percentage'], reverse=True)
    return jsonify(matches)


# REST API - FRIENDS
@app.route('/api/friends', methods=['GET'])
def get_friends():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    friends = db.get_friends(user_id)
    # Append online status
    with ws_lock:
        for f in friends:
            f['online'] = f['id'] in ws_connections

    return jsonify(friends)


@app.route('/api/friends/pending', methods=['GET'])
def get_pending():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify(db.get_pending_requests(user_id))


@app.route('/api/friends/request', methods=['POST'])
def request_friend():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    data = request.json or {}
    receiver_id = data.get('receiver_id')
    username = data.get('username')

    if not receiver_id and username:
        target_user = db.get_user_by_username(username.strip())
        if not target_user:
            return jsonify({'error': f"User '{username}' not found"}), 404
        receiver_id = target_user['id']

    if not receiver_id:
        return jsonify({'error': 'Receiver ID or Username is required'}), 400

    if receiver_id == user_id:
        return jsonify({'error': 'You cannot add yourself as a friend'}), 400

    success, res = db.send_friend_request(user_id, receiver_id)
    if not success:
        return jsonify({'error': res}), 400

    # Create notification for receiver
    sender = db.get_user_by_id(user_id)
    notif = db.create_notification(receiver_id, user_id, sender['display_name'], 'friend_request', res['id'])
    if notif:
        send_to_user(receiver_id, {
            'type': 'notification',
            'notification': notif
        })

    return jsonify({'message': 'Friend request sent', 'request': res}), 201


@app.route('/api/friends/accept', methods=['POST'])
def accept_friend():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    data = request.json or {}
    sender_id = data.get('sender_id')  # The one who initiated the request
    sender_id = data.get('sender_id')
    if not sender_id:
        return jsonify({'error': 'Sender ID is required'}), 400

    success = db.accept_friend_request(sender_id, user_id)
    if not success:
        return jsonify({'error': 'No pending request found'}), 404

    # Notify sender that their request was accepted
    receiver = db.get_user_by_id(user_id)
    notif = db.create_notification(sender_id, user_id, receiver['display_name'], 'friend_accept', user_id)
    if notif:
        send_to_user(sender_id, {
            'type': 'notification',
            'notification': notif
        })

    # Broadcast online status since they are now friends
    with ws_lock:
        is_user_online = user_id in ws_connections
        is_sender_online = sender_id in ws_connections

    if is_user_online:
        send_to_user(sender_id, {'type': 'online_status', 'userId': user_id, 'status': 'online'})
    if is_sender_online:
        send_to_user(user_id, {'type': 'online_status', 'userId': sender_id, 'status': 'online'})

    return jsonify({'message': 'Friend request accepted'}), 200


@app.route('/api/friends/reject', methods=['POST'])
def reject_friend():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    data = request.json or {}
    sender_id = data.get('sender_id')
    if not sender_id:
        return jsonify({'error': 'Sender ID is required'}), 400

    success = db.reject_friend_request(sender_id, user_id)
    if not success:
        return jsonify({'error': 'No pending request found'}), 404

    return jsonify({'message': 'Friend request rejected'}), 200


@app.route('/api/friends/remove', methods=['POST'])
def remove_friend():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    data = request.json or {}
    friend_id = data.get('friend_id')
    if not friend_id:
        return jsonify({'error': 'Friend ID is required'}), 400

    success = db.remove_friend(user_id, friend_id)
    if not success:
        return jsonify({'error': 'Friend connection not found'}), 404

    # Inform other user that they were unfriended (removes them from online listing)
    send_to_user(friend_id, {
        'type': 'online_status',
        'userId': user_id,
        'status': 'offline'
    })

    return jsonify({'message': 'Friend removed'}), 200


# REST API - POSTS
@app.route('/api/posts', methods=['POST'])
def create_post():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    content = request.form.get('content', '').strip()
    privacy = request.form.get('privacy', 'public')  # public, friends, private
    privacy = request.form.get('privacy', 'public')
    is_anonymous = request.form.get('is_anonymous', 'false').lower() == 'true'

    media_url = ''
    media_type = ''

    if 'media' in request.files:
        file = request.files['media']
        if file and file.filename != '':
            ext = file.filename.rsplit('.', 1)[1].lower() if '.' in file.filename else 'png'
            filename = f"post_{user_id}_{int(datetime.datetime.utcnow().timestamp())}.{ext}"
            filepath = os.path.join(app.config['UPLOAD_FOLDER'], filename)
            file.save(filepath)

            media_url = f"/uploads/{filename}"
            if ext in ['mp4', 'webm', 'ogg']:
                media_type = 'video'
            else:
                media_type = 'image'

    post = db.create_post(user_id, content, media_url, media_type, privacy)
    post = db.create_post(user_id, content, media_url, media_type, privacy, is_anonymous)
    if not post:
        return jsonify({'error': 'Failed to create post'}), 500

    # Broadcast to friends and self
    post_event = {
        'type': 'new_post',
        'post': post
    }

    # Broadcast to self
    send_to_user(user_id, post_event)

    # Broadcast to friends if public or friends-only
    if privacy in ['public', 'friends']:
        broadcast_to_friends(user_id, post_event)
    # Broadcast
    if is_anonymous:
        # Anonymous posts broadcast to ALL users on the WebSocket server (for peer support board)
        # We can just broadcast to everyone online!
        with ws_lock:
            all_sockets = [s for sublist in ws_connections.values() for s in sublist]

        async def broadcast_all():
            payload = json.dumps(post_event)
            for ws in all_sockets:
                try:
                    await ws.send(payload)
                except Exception:
                    pass

        if ws_loop:
            asyncio.run_coroutine_threadsafe(broadcast_all(), ws_loop)
    else:
        # Normal posts broadcast to author and friends
        send_to_user(user_id, post_event)
        if privacy in ['public', 'friends']:
            broadcast_to_friends(user_id, post_event)

    return jsonify(post), 201


@app.route('/api/posts', methods=['GET'])
def get_feed():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify(db.get_feed_posts(user_id))


@app.route('/api/posts/anonymous', methods=['GET'])
def get_anonymous():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify(db.get_anonymous_posts())


@app.route('/api/posts/<post_id>/like', methods=['POST'])
def like_post(post_id):
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    success, liked, likes_count = db.toggle_like_post(post_id, user_id)
    if not success:
        return jsonify({'error': 'Post not found'}), 404

    # Notify post author if liked and it's not self
    posts = db._load_json('posts.json')
    post_author_id = None
    is_anonymous = False
    for p in posts:
        if p['id'] == post_id:
            post_author_id = p['author_id']
            is_anonymous = p.get('is_anonymous', False)
            break

    sender = db.get_user_by_id(user_id)

    # Notify author if liked and not self (for anonymous posts, we still notify author without revealing their identity)
    if liked and post_author_id and post_author_id != user_id:
        notif = db.create_notification(post_author_id, user_id, sender['display_name'], 'like', post_id)
        notif_type = 'like'
        notif = db.create_notification(post_author_id, user_id, sender['display_name'], notif_type, post_id)
        if notif:
            send_to_user(post_author_id, {
                'type': 'notification',
                'notification': notif
            })

    # Broadcast like status update to author and friends
    # Broadcast like status
    like_event = {
        'type': 'post_like',
        'postId': post_id,
        'likesCount': likes_count,
        'likedBy': user_id
    }
    send_to_user(user_id, like_event)
    if post_author_id:
        send_to_user(post_author_id, like_event)
        broadcast_to_friends(post_author_id, like_event)

    if is_anonymous:
        # Broadcast to everyone online for anonymous updates
        with ws_lock:
            all_sockets = [s for sublist in ws_connections.values() for s in sublist]

        async def broadcast_all():
            payload = json.dumps(like_event)
            for ws in all_sockets:
                try:
                    await ws.send(payload)
                except Exception:
                    pass

        if ws_loop:
            asyncio.run_coroutine_threadsafe(broadcast_all(), ws_loop)
    else:
        send_to_user(user_id, like_event)
        if post_author_id:
            send_to_user(post_author_id, like_event)
            broadcast_to_friends(post_author_id, like_event)

    return jsonify({'liked': liked, 'likes_count': likes_count}), 200


# REST API - COMMENTS
@app.route('/api/posts/<post_id>/comments', methods=['POST'])
def add_comment(post_id):
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    data = request.json or {}
    content = data.get('content', '').strip()
    if not content:
        return jsonify({'error': 'Comment content is required'}), 400

    comment = db.add_comment(post_id, user_id, content)
    if not comment:
        return jsonify({'error': 'Failed to comment'}), 500

    # Notify post author if not self
    posts = db._load_json('posts.json')
    post_author_id = None
    is_anonymous = False
    for p in posts:
        if p['id'] == post_id:
            post_author_id = p['author_id']
            is_anonymous = p.get('is_anonymous', False)
            break

    sender = db.get_user_by_id(user_id)
    if post_author_id and post_author_id != user_id:
        notif = db.create_notification(post_author_id, user_id, sender['display_name'], 'comment', post_id)
        if notif:
            send_to_user(post_author_id, {
                'type': 'notification',
                'notification': notif
            })

    # Broadcast new comment to author and friends
    comment_event = {
        'type': 'new_comment',
        'postId': post_id,
        'comment': comment
    }
    send_to_user(user_id, comment_event)
    if post_author_id:
        send_to_user(post_author_id, comment_event)
        broadcast_to_friends(post_author_id, comment_event)

    if is_anonymous:
        # Broadcast comment to everyone online
        with ws_lock:
            all_sockets = [s for sublist in ws_connections.values() for s in sublist]

        async def broadcast_all():
            payload = json.dumps(comment_event)
            for ws in all_sockets:
                try:
                    await ws.send(payload)
                except Exception:
                    pass

        if ws_loop:
            asyncio.run_coroutine_threadsafe(broadcast_all(), ws_loop)
    else:
        send_to_user(user_id, comment_event)
        if post_author_id:
            send_to_user(post_author_id, comment_event)
            broadcast_to_friends(post_author_id, comment_event)

    return jsonify(comment), 201


@app.route('/api/posts/<post_id>/comments', methods=['GET'])
def get_comments(post_id):
    current_user_id = get_user_id_from_request()
    if not current_user_id:
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify(db.get_comments(post_id))


# REST API - NOTIFICATIONS
@app.route('/api/notifications', methods=['GET'])
def get_notifications():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401
    return jsonify(db.get_notifications(user_id))


@app.route('/api/notifications/read', methods=['POST'])
def read_notifications():
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401
    db.mark_notifications_as_read(user_id)
    return jsonify({'message': 'Notifications marked as read'}), 200


# REST API - CHAT
@app.route('/api/chat/<friend_id>', methods=['GET'])
def get_chat(friend_id):
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    # Double check friendship
    status = db.get_friend_status(user_id, friend_id)
    if status != 'friends':
        return jsonify({'error': 'You can only chat with friends'}), 403

    return jsonify(db.get_chat_history(user_id, friend_id))


@app.route('/api/chat/<friend_id>/send', methods=['POST'])
def send_chat(friend_id):
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    data = request.json or {}
    content = data.get('content', '').strip()
    if not content:
        return jsonify({'error': 'Message content is required'}), 400

    status = db.get_friend_status(user_id, friend_id)
    if status != 'friends':
        return jsonify({'error': 'You can only chat with friends'}), 403

    msg = db.send_chat_message(user_id, friend_id, content)
    if not msg:
        return jsonify({'error': 'Failed to send message'}), 500

    # Broadcast via WS to sender and receiver
    send_to_user(user_id, {'type': 'chat_message', 'message': msg})
    send_to_user(friend_id, {'type': 'chat_message', 'message': msg})

    return jsonify(msg), 201


@app.route('/api/chat/<friend_id>/read', methods=['POST'])
def read_chat(friend_id):
    user_id = get_user_id_from_request()
    if not user_id:
        return jsonify({'error': 'Unauthorized'}), 401

    db.mark_chat_messages_as_read(friend_id, user_id)
    return jsonify({'message': 'Messages marked as read'}), 200


# STATIC FILES
PUBLIC_FOLDER = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'public')


@app.route('/')
def index():
    return send_from_directory(PUBLIC_FOLDER, 'index.html')


@app.route('/<path:path>')
def serve_public(path):
    if os.path.exists(os.path.join(PUBLIC_FOLDER, path)):
        return send_from_directory(PUBLIC_FOLDER, path)
    return send_from_directory(PUBLIC_FOLDER, 'index.html')


@app.route('/uploads/<filename>')
def serve_uploads(filename):
    return send_from_directory(app.config['UPLOAD_FOLDER'], filename)


# WEBSOCKET SERVER LOGIC
async def ws_handler(websocket, path=None):
    # Parse query parameters to extract token
    # ws path is usually passed as query string by libraries or url parsing
    # Let's extract token from the path
    # Fix the path check to prevent AttributeError in websockets v14+
    request_path = path or (websocket.request.path if hasattr(websocket, 'request') else '/')
    parsed = urllib.parse.urlparse(request_path)
    params = urllib.parse.parse_qs(parsed.query)
    token = params.get('token', [None])[0]

    user_id = sessions.get(token)
    if not user_id:
        # Reject connection
        await websocket.close(1008, "Invalid auth token")
        return

    # Register connection
    with ws_lock:
        if user_id not in ws_connections:
            ws_connections[user_id] = set()
        ws_connections[user_id].add(websocket)
        is_first_conn = len(ws_connections[user_id]) == 1

    # If this is the user's first active connection, broadcast online status
    if is_first_conn:
        broadcast_to_friends(user_id, {
            'type': 'online_status',
            'userId': user_id,
            'status': 'online'
        })

    try:
        # Keep connection open and listen for messages if needed
        # (Though most updates are pushed from REST actions, we can support client pings)
        async for message in websocket:
            # Handle client-side events if any, e.g. ping
            try:
                data = json.loads(message)
                if data.get('type') == 'ping':
                    await websocket.send(json.dumps({'type': 'pong'}))
            except Exception:
                pass
    except websockets.exceptions.ConnectionClosed:
        pass
    finally:
        # Unregister connection
        with ws_lock:
            if user_id in ws_connections:
                ws_connections[user_id].discard(websocket)
                if not ws_connections[user_id]:
                    del ws_connections[user_id]
                    is_last_conn = True
                else:
                    is_last_conn = False
            else:
                is_last_conn = False

        # If no more connections exist for this user, broadcast offline status
        if is_last_conn:
            broadcast_to_friends(user_id, {
                'type': 'online_status',
                'userId': user_id,
                'status': 'offline'
            })


async def main_ws():
    async with websockets.serve(ws_handler, "0.0.0.0", 3001):
        await asyncio.Future()  # run forever


def run_ws_server():
    global ws_loop
    # Set event loop for this background thread
    ws_loop = asyncio.new_event_loop()
    asyncio.set_event_loop(ws_loop)

    ws_loop.run_until_complete(main_ws())


async def main_ws():
    async with websockets.serve(ws_handler, "0.0.0.0", 3001):
        await asyncio.Future()  # run forever


if __name__ == '__main__':
    # Start WebSocket server thread
    ws_thread = threading.Thread(target=run_ws_server, daemon=True)
    ws_thread.start()

    # Start Flask API server on port 3000
    print("Starting VibeNet Server: Flask API on port 3000, WebSockets on port 3001...")
    app.run(host='0.0.0.0', port=3000, debug=False, threaded=True)
