/**
 * MoodLink - Frontend App Controller (Routing, API client, WebSocket dispatcher)
 */

// Global Application State
const state = {
  token: localStorage.getItem('moodlink_token') || null,
  user: null,
  activeTab: 'feed-tab',
  ws: null,
  friends: [],
  pendingRequests: [],
  onlineFriends: new Set(),
  activeChats: {}, // friendId -> { element, collapsed: boolean }
};

// API Client Helper
async function api(path, method = 'GET', body = null, isMultipart = false) {
  const headers = {};
  if (state.token) {
    headers['Authorization'] = `Bearer ${state.token}`;
  }
  
  let options = { method, headers };

  if (body) {
    if (isMultipart) {
      options.body = body;
    } else {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
  }

  const response = await fetch(path, options);
  
  if (response.status === 401) {
    logout();
    throw new Error('Unauthorized');
  }

  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || 'API Error');
  }
  return data;
}

// Authentication Check
async function checkAuth() {
  if (!state.token) {
    showAuthScreen();
    return;
  }
  try {
    state.user = await api('/api/auth/me');
    showAppScreen();
    initWebSocket();
    loadAppData();
  } catch (err) {
    console.error("Auth validation failed:", err);
    logout();
  }
}

// Global App Data Loading
async function loadAppData() {
  try {
    await Promise.all([
      loadFriends(),
      loadPendingRequests(),
      loadNotifications(),
      loadFeed()
    ]);
  } catch (err) {
    console.error("Failed to load initial app data:", err);
  }
}

// Load Lists
async function loadFriends() {
  state.friends = await api('/api/friends');
  state.onlineFriends.clear();
  state.friends.forEach(f => {
    if (f.online) state.onlineFriends.add(f.id);
  });
  
  if (window.UI) {
    window.UI.renderOnlineFriends();
    window.UI.renderMoodMap();
  }
}

async function loadPendingRequests() {
  state.pendingRequests = await api('/api/friends/pending');
  if (window.UI) {
    window.UI.renderPendingRequests();
    window.UI.updateFriendBadge();
  }
}

async function loadNotifications() {
  const notifs = await api('/api/notifications');
  if (window.UI) {
    window.UI.renderNotifications(notifs);
  }
}

async function loadFeed() {
  if (window.UI) window.UI.showFeedLoader();
  try {
    const posts = await api('/api/posts');
    if (window.UI) window.UI.renderFeed(posts);
  } catch (e) {
    console.error("Error loading feed:", e);
  }
}

// Load Anonymous Support Board posts
async function loadAnonymousPosts() {
  if (window.UI) window.UI.showAnonFeedLoader();
  try {
    const posts = await api('/api/posts/anonymous');
    if (window.UI) window.UI.renderAnonymousFeed(posts);
  } catch (e) {
    console.error("Error loading support vibes:", e);
  }
}

// Load Vibe Match Recommendations
async function loadVibeMatches() {
  const listContainer = document.getElementById('vibe-match-list');
  if (listContainer) {
    listContainer.innerHTML = `<div class="placeholder-msg"><i class="fa-solid fa-spinner fa-spin"></i> Finding compatible matches...</div>`;
  }
  try {
    const matches = await api('/api/users/match');
    if (window.UI) {
      window.UI.renderVibeMatches(matches);
    }
  } catch(e) {
    console.error("Error loading match vibes:", e);
  }
}

// Initialize WebSockets
function initWebSocket() {
  if (state.ws) {
    try { state.ws.close(); } catch (e) {}
  }
  
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${protocol}//${window.location.hostname}:3001/?token=${state.token}`;
  
  console.log("Connecting to WebSocket:", wsUrl);
  state.ws = new WebSocket(wsUrl);

  state.ws.onopen = () => {
    console.log("WebSocket connected!");
  };

  state.ws.onmessage = (event) => {
    try {
      const data = jsonParseSafe(event.data);
      if (!data) return;
      handleWebSocketMessage(data);
    } catch (err) {
      console.error("Error processing ws payload:", err);
    }
  };

  state.ws.onclose = (e) => {
    console.log("WebSocket disconnected. Reconnecting in 3s...");
    if (state.token) {
      setTimeout(initWebSocket, 3000);
    }
  };

  state.ws.onerror = (err) => {
    console.error("WebSocket error:", err);
  };
}

// WebSocket Message Handlers
function handleWebSocketMessage(data) {
  console.log("WS Event:", data);
  
  switch(data.type) {
    case 'online_status':
      if (data.status === 'online') {
        state.onlineFriends.add(data.userId);
      } else {
        state.onlineFriends.delete(data.userId);
      }
      if (window.UI) {
        window.UI.renderOnlineFriends();
        window.UI.updatePostAvatarOnlineIndicators(data.userId, data.status === 'online');
        window.UI.renderMoodMap();
      }
      break;
      
    case 'mood_update':
      // A friend updated their mood
      const friend = state.friends.find(f => f.id === data.userId);
      if (friend) {
        friend.current_mood = data.mood;
      }
      
      // Update UI displays
      if (window.UI) {
        window.UI.updateUIMoodForUser(data.userId, data.mood);
        window.UI.renderMoodMap();
        
        // Show notification toast if friend checked in
        if (friend && data.userId !== state.user.id) {
          const moodEmoji = window.UI.getMoodEmoji(data.mood);
          window.UI.showToast(`${friend.display_name} checked in as feeling ${moodEmoji} ${data.mood}`, 'info');
        }
      }
      
      // If it is the current user updating their mood, refresh matching recommendations
      if (data.userId === state.user.id) {
        state.user.current_mood = data.mood;
        if (state.activeTab === 'vibe-match-tab') {
          loadVibeMatches();
        }
      }
      break;
      
    case 'new_post':
      if (window.UI) {
        if (data.post.is_anonymous) {
          // If support board is active, prepend post
          window.UI.prependPostToAnonFeed(data.post);
        } else {
          // Normal feed
          window.UI.prependPostToFeed(data.post);
          if (data.post.author_id !== state.user.id) {
            window.UI.showToast(`New post from ${data.post.author_name}!`, 'info');
          }
        }
      }
      break;
      
    case 'post_like':
      if (window.UI) {
        window.UI.updatePostLikes(data.postId, data.likesCount, data.likedBy === state.user.id);
      }
      break;
      
    case 'new_comment':
      if (window.UI) {
        window.UI.appendCommentToPost(data.postId, data.comment);
      }
      break;
      
    case 'notification':
      const badge = document.getElementById('header-notif-dot');
      if (badge) {
        badge.classList.remove('hide');
      }
      loadNotifications();
      
      if (window.UI) {
        let msg = '';
        if (data.notification.type === 'like') msg = `${data.notification.sender_name} liked your post.`;
        else if (data.notification.type === 'comment') msg = `${data.notification.sender_name} commented on your post.`;
        else if (data.notification.type === 'friend_request') {
          msg = `${data.notification.sender_name} sent you a friend request.`;
          loadPendingRequests();
        } else if (data.notification.type === 'friend_accept') {
          msg = `${data.notification.sender_name} accepted your friend request.`;
          loadFriends();
        }
        window.UI.showToast(msg, 'info');
      }
      break;
      
    case 'chat_message':
      const msg = data.message;
      const isSentByMe = msg.sender_id === state.user.id;
      const friendId = isSentByMe ? msg.receiver_id : msg.sender_id;
      
      if (state.activeChats[friendId]) {
        if (window.UI) {
          window.UI.appendChatMessage(friendId, msg, isSentByMe);
          if (!isSentByMe && !state.activeChats[friendId].collapsed) {
            api(`/api/chat/${friendId}/read`, 'POST').catch(() => {});
          }
        }
      } else if (!isSentByMe) {
        const friend = state.friends.find(f => f.id === friendId);
        const name = friend ? friend.display_name : 'A friend';
        if (window.UI) {
          window.UI.showToast(`New message from ${name}: "${msg.content.substring(0, 30)}..."`, 'success');
        }
      }
      break;
  }
}

// SPA Router
function switchTab(tabId) {
  state.activeTab = tabId;
  
  // Update sidebar active selection
  document.querySelectorAll('.nav-item').forEach(el => {
    if (el.getAttribute('data-tab') === tabId) {
      el.classList.add('active');
    } else {
      el.classList.remove('active');
    }
  });

  // Switch content section
  document.querySelectorAll('.tab-content').forEach(el => {
    if (el.id === tabId) {
      el.classList.add('active');
    } else {
      el.classList.remove('active');
    }
  });

  // Load Tab Specifics
  if (tabId === 'feed-tab') {
    loadFeed();
  } else if (tabId === 'vibe-match-tab') {
    loadVibeMatches();
  } else if (tabId === 'mood-map-tab') {
    loadFriends();
  } else if (tabId === 'support-tab') {
    loadAnonymousPosts();
  } else if (tabId === 'profile-tab') {
    showUserProfile(state.user.id);
  } else if (tabId === 'settings-tab') {
    loadPendingRequests();
    loadNotifications();
    
    // Clear notifications dot on bell
    const badge = document.getElementById('header-notif-dot');
    if (badge) {
      badge.classList.add('hide');
    }
    api('/api/notifications/read', 'POST').catch(() => {});
  }
}

// View profile page details
async function showUserProfile(profileId) {
  if (window.UI) window.UI.showProfileLoader();
  switchTab('profile-tab');

  try {
    const profile = await api(`/api/users/profile/${profileId}`);
    const allPosts = await api('/api/posts');
    const userPosts = allPosts.filter(p => p.author_id === profileId);
    
    if (window.UI) {
      window.UI.renderProfile(profile, userPosts, profileId === state.user.id);
    }
  } catch (err) {
    console.error("Failed to load user profile:", err);
  }
}

// Authenticated Screen transitions
function showAuthScreen() {
  document.getElementById('auth-screen').classList.remove('hide');
  document.getElementById('main-app').classList.add('hide');
  document.body.parentElement.classList.add('auth-required');
}

function showAppScreen() {
  document.getElementById('auth-screen').classList.add('hide');
  document.getElementById('main-app').classList.remove('hide');
  document.body.parentElement.classList.remove('auth-required');
  
  // Set header greeting & summaries
  const greetingEl = document.getElementById('feed-greeting-name');
  if (greetingEl) {
    greetingEl.textContent = `Good Morning, ${state.user.display_name} 👋`;
  }
  
  document.getElementById('user-summary-name').textContent = state.user.display_name;
  document.getElementById('user-summary-username').textContent = `@${state.user.username}`;
  
  const avatarEl = document.getElementById('user-summary-avatar');
  const postCreatorAvatar = document.getElementById('post-creator-avatar');
  
  if (state.user.avatar) {
    avatarEl.src = state.user.avatar;
    avatarEl.classList.remove('default-avatar');
    if (postCreatorAvatar) {
      postCreatorAvatar.src = state.user.avatar;
      postCreatorAvatar.classList.remove('default-avatar');
    }
  } else {
    avatarEl.removeAttribute('src');
    avatarEl.classList.add('default-avatar');
    if (postCreatorAvatar) {
      postCreatorAvatar.removeAttribute('src');
      postCreatorAvatar.classList.add('default-avatar');
    }
  }
  
  // Sync the home feed mood check-in active button
  if (window.UI) {
    window.UI.syncActiveMoodCheckin(state.user.current_mood);
  }
}

// Logout
function logout() {
  localStorage.removeItem('moodlink_token');
  state.token = null;
  state.user = null;
  state.friends = [];
  state.onlineFriends.clear();
  
  if (state.ws) {
    try { state.ws.close(); } catch(e) {}
    state.ws = null;
  }
  
  Object.keys(state.activeChats).forEach(id => {
    state.activeChats[id].element.remove();
  });
  state.activeChats = {};
  
  showAuthScreen();
}

function jsonParseSafe(str) {
  try { return JSON.parse(str); }
  catch(e) { return null; }
}

// Global Listeners & Hooks
document.addEventListener('DOMContentLoaded', () => {
  // Sidebar tab click
  document.querySelectorAll('.nav-item').forEach(el => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      const tab = el.getAttribute('data-tab');
      switchTab(tab);
    });
  });

  // Auth switches
  document.getElementById('to-signup').addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('login-form').classList.remove('active');
    document.getElementById('register-form').classList.add('active');
    document.getElementById('auth-error').classList.add('hide');
  });

  document.getElementById('to-login').addEventListener('click', (e) => {
    e.preventDefault();
    document.getElementById('register-form').classList.remove('active');
    document.getElementById('login-form').classList.add('active');
    document.getElementById('auth-error').classList.add('hide');
  });

  // Forms submit
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = document.getElementById('auth-error');
    errorEl.classList.add('hide');
    
    const username = document.getElementById('login-username').value;
    const password = document.getElementById('login-password').value;

    try {
      const res = await api('/api/auth/login', 'POST', { username, password });
      state.token = res.token;
      state.user = res.user;
      localStorage.setItem('moodlink_token', res.token);
      
      showAppScreen();
      initWebSocket();
      loadAppData();
    } catch(err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove('hide');
    }
  });

  document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errorEl = document.getElementById('auth-error');
    errorEl.classList.add('hide');
    
    const username = document.getElementById('reg-username').value;
    const display_name = document.getElementById('reg-display-name').value;
    const password = document.getElementById('reg-password').value;

    try {
      const res = await api('/api/auth/register', 'POST', { username, display_name, password });
      state.token = res.token;
      state.user = res.user;
      localStorage.setItem('moodlink_token', res.token);
      
      showAppScreen();
      initWebSocket();
      loadAppData();
    } catch(err) {
      errorEl.textContent = err.message;
      errorEl.classList.remove('hide');
    }
  });

  document.getElementById('logout-btn').addEventListener('click', (e) => {
    e.preventDefault();
    logout();
  });

  // Notification button redirection
  const bell = document.getElementById('notif-bell-btn');
  if (bell) {
    bell.addEventListener('click', () => {
      switchTab('settings-tab');
    });
  }

  // Check auth on boot
  checkAuth();
});
