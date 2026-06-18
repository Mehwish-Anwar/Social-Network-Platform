/**
 * MoodLink - Frontend UI rendering & interaction controller
 */

window.UI = (() => {

  // ==========================================================================
  // Emojis Mapping & UI Pill badges
  // ==========================================================================
  const moodMap = {
    happy: { emoji: '😊', label: 'Happy', colorClass: 'happy' },
    sad: { emoji: '🥺', label: 'Sad', colorClass: 'sad' },
    angry: { emoji: '😡', label: 'Angry', colorClass: 'angry' },
    motivated: { emoji: '🔥', label: 'Motivated', colorClass: 'motivated' },
    relaxed: { emoji: '😌', label: 'Relaxed', colorClass: 'relaxed' },
    lonely: { emoji: '💔', label: 'Lonely', colorClass: 'lonely' }
  };

  function getMoodEmoji(mood) {
    if (!mood) return '';
    const m = mood.toLowerCase();
    return moodMap[m] ? moodMap[m].emoji : '';
  }

  function getMoodBadgeHTML(mood) {
    if (!mood || mood === 'none') return '';
    const m = mood.toLowerCase();
    const config = moodMap[m];
    if (!config) return '';
    return `<span class="user-mood-badge ${config.colorClass}">${config.emoji} ${config.label}</span>`;
  }

  function escapeHTML(str) {
    if (!str) return '';
    return str.replace(/[&<>'"]/g, 
      tag => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[tag] || tag)
    );
  }

  function formatTimeAgo(isoString) {
    const date = new Date(isoString);
    const now = new Date();
    const seconds = Math.floor((now - date) / 1000);
    
    if (seconds < 5) return 'Just now';
    if (seconds < 60) return `${seconds}s ago`;
    
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ago`;
    
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    
    const days = Math.floor(hours / 24);
    if (days < 7) return `${days}d ago`;
    
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  // Floating Toast Notifications
  function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    let iconClass = 'fa-circle-info';
    if (type === 'success') iconClass = 'fa-circle-check';
    else if (type === 'warning') iconClass = 'fa-triangle-exclamation';
    else if (type === 'error') iconClass = 'fa-circle-exclamation';

    toast.innerHTML = `
      <i class="fa-solid ${iconClass}"></i>
      <div class="toast-body">${escapeHTML(message)}</div>
      <button class="toast-close"><i class="fa-solid fa-xmark"></i></button>
    `;

    container.appendChild(toast);

    toast.querySelector('.toast-close').addEventListener('click', () => {
      toast.remove();
    });

    setTimeout(() => {
      toast.style.animation = 'fadeIn 0.25s reverse forwards';
      setTimeout(() => toast.remove(), 250);
    }, 4000);
  }

  // ==========================================================================
  // Emojis Check-in & Selection (Home Widget & Modal Picker)
  // ==========================================================================

  // Mood banner buttons click handler
  document.querySelectorAll('.mood-strip-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const mood = btn.getAttribute('data-mood');
      try {
        const user = await api('/api/users/mood', 'POST', { mood });
        state.user = user;
        syncActiveMoodCheckin(mood);
        showToast(`Your mood was updated to ${getMoodEmoji(mood)} ${mood}!`, 'success');
      } catch(e) {
        showToast(e.message, 'error');
      }
    });
  });

  // Modal selector grid highlights
  let selectedPickerMood = null;
  document.querySelectorAll('.mood-picker-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.mood-picker-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      selectedPickerMood = btn.getAttribute('data-mood');
    });
  });

  // Modal Picker submit
  const modalMoodSubmit = document.getElementById('modal-update-mood-submit');
  if (modalMoodSubmit) {
    modalMoodSubmit.addEventListener('click', async () => {
      if (!selectedPickerMood) {
        showToast('Please select a mood first', 'warning');
        return;
      }
      try {
        const user = await api('/api/users/mood', 'POST', { mood: selectedPickerMood });
        state.user = user;
        syncActiveMoodCheckin(selectedPickerMood);
        document.getElementById('mood-picker-modal').classList.add('hide');
        showToast(`Mood updated to ${getMoodEmoji(selectedPickerMood)} ${selectedPickerMood}!`, 'success');
      } catch(e) {
        showToast(e.message, 'error');
      }
    });
  }

  // Open picker modal
  const openPickerBtn = document.getElementById('trigger-mood-modal-btn');
  if (openPickerBtn) {
    openPickerBtn.addEventListener('click', () => {
      const currentMood = state.user ? state.user.current_mood : 'none';
      document.querySelectorAll('.mood-picker-btn').forEach(btn => {
        if (btn.getAttribute('data-mood') === currentMood) {
          btn.classList.add('active');
          selectedPickerMood = currentMood;
        } else {
          btn.classList.remove('active');
        }
      });
      document.getElementById('mood-picker-modal').classList.remove('hide');
    });
  }

  function syncActiveMoodCheckin(mood) {
    document.querySelectorAll('.mood-strip-btn').forEach(btn => {
      if (btn.getAttribute('data-mood') === mood) {
        btn.classList.add('active');
      } else {
        btn.classList.remove('active');
      }
    });
    
    // Update global greeting name
    const greetingEl = document.getElementById('feed-greeting-name');
    if (greetingEl && state.user) {
      greetingEl.textContent = `Good Morning, ${state.user.display_name} ${getMoodEmoji(mood)}` ;
    }
  }

  // ==========================================================================
  // Post Creator & Previews
  // ==========================================================================

  const mediaInput = document.getElementById('post-media-file');
  const previewContainer = document.getElementById('media-preview-container');
  const imgPreview = document.getElementById('image-preview');
  const videoPreview = document.getElementById('video-preview');
  const clearMediaBtn = document.getElementById('clear-media-preview');

  if (mediaInput) {
    mediaInput.addEventListener('change', () => {
      const file = mediaInput.files[0];
      if (!file) {
        resetMediaUpload();
        return;
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        previewContainer.classList.remove('hide');
        if (file.type.startsWith('video/')) {
          videoPreview.src = e.target.result;
          videoPreview.classList.remove('hide');
          imgPreview.classList.add('hide');
        } else {
          imgPreview.src = e.target.result;
          imgPreview.classList.remove('hide');
          videoPreview.classList.add('hide');
        }
      };
      reader.readAsDataURL(file);
    });
  }

  if (clearMediaBtn) {
    clearMediaBtn.addEventListener('click', () => {
      resetMediaUpload();
    });
  }

  function resetMediaUpload() {
    if (mediaInput) mediaInput.value = '';
    if (previewContainer) previewContainer.classList.add('hide');
    if (imgPreview) { imgPreview.src = ''; imgPreview.classList.add('hide'); }
    if (videoPreview) { videoPreview.src = ''; videoPreview.classList.add('hide'); }
  }

  // Submit Post
  const createPostBtn = document.getElementById('create-post-btn');
  if (createPostBtn) {
    createPostBtn.addEventListener('click', async () => {
      const content = document.getElementById('post-content-input').value.trim();
      const privacy = document.getElementById('post-privacy-select').value;
      const file = mediaInput ? mediaInput.files[0] : null;

      if (!content && !file) {
        showToast('Please write a thought or attach media to share.', 'warning');
        return;
      }

      createPostBtn.disabled = true;
      createPostBtn.textContent = 'Posting...';

      const formData = new FormData();
      formData.append('content', content);
      formData.append('privacy', privacy);
      formData.append('is_anonymous', 'false'); // Regular post
      if (file) {
        formData.append('media', file);
      }

      try {
        await api('/api/posts', 'POST', formData, true);
        document.getElementById('post-content-input').value = '';
        resetMediaUpload();
        showToast('Vibe shared successfully!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        createPostBtn.disabled = false;
        createPostBtn.textContent = 'Post';
      }
    });
  }

  // Anonymous Support write modal submit
  const anonPostForm = document.getElementById('anonymous-post-form');
  if (anonPostForm) {
    anonPostForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const content = document.getElementById('anon-post-content').value.trim();
      if (!content) return;

      const submitBtn = document.getElementById('anon-post-submit-btn');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Posting anonymously...';

      const formData = new FormData();
      formData.append('content', content);
      formData.append('privacy', 'public');
      formData.append('is_anonymous', 'true');

      try {
        await api('/api/posts', 'POST', formData, true);
        document.getElementById('anon-post-content').value = '';
        document.getElementById('anonymous-post-modal').classList.add('hide');
        showToast('Shared anonymously on Support board.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Post Anonymously';
      }
    });
  }

  const openAnonModalBtn = document.getElementById('write-anonymous-post-btn');
  if (openAnonModalBtn) {
    openAnonModalBtn.addEventListener('click', () => {
      document.getElementById('anonymous-post-modal').classList.remove('hide');
    });
  }

  // Render feeds
  function renderFeed(posts) {
    const feedContainer = document.getElementById('posts-feed');
    if (!feedContainer) return;

    if (posts.length === 0) {
      feedContainer.innerHTML = `
        <div class="feed-placeholder glass-panel">
          <i class="fa-solid fa-face-meh"></i>
          <p>No vibe updates shared in your network. Be the first!</p>
        </div>
      `;
      return;
    }

    feedContainer.innerHTML = '';
    posts.forEach(post => {
      feedContainer.appendChild(buildPostCard(post));
    });
  }

  function showFeedLoader() {
    const feedContainer = document.getElementById('posts-feed');
    if (feedContainer) {
      feedContainer.innerHTML = `
        <div class="feed-placeholder glass-panel"><i class="fa-solid fa-spinner fa-spin"></i><p>Loading vibes...</p></div>
      `;
    }
  }

  function renderAnonymousFeed(posts) {
    const feedContainer = document.getElementById('anonymous-posts-feed');
    if (!feedContainer) return;

    if (posts.length === 0) {
      feedContainer.innerHTML = `
        <div class="feed-placeholder glass-panel">
          <i class="fa-solid fa-hand-holding-hand"></i>
          <p>The support board is quiet. Share how you feel anonymously!</p>
        </div>
      `;
      return;
    }

    feedContainer.innerHTML = '';
    posts.forEach(post => {
      feedContainer.appendChild(buildPostCard(post));
    });
  }

  function showAnonFeedLoader() {
    const feedContainer = document.getElementById('anonymous-posts-feed');
    if (feedContainer) {
      feedContainer.innerHTML = `
        <div class="feed-placeholder glass-panel"><i class="fa-solid fa-spinner fa-spin"></i><p>Loading support board...</p></div>
      `;
    }
  }

  function prependPostToFeed(post) {
    const feedContainer = document.getElementById('posts-feed');
    if (!feedContainer) return;
    const placeholder = feedContainer.querySelector('.feed-placeholder');
    if (placeholder) feedContainer.innerHTML = '';
    feedContainer.insertBefore(buildPostCard(post), feedContainer.firstChild);
  }

  function prependPostToAnonFeed(post) {
    const feedContainer = document.getElementById('anonymous-posts-feed');
    if (!feedContainer) return;
    const placeholder = feedContainer.querySelector('.feed-placeholder');
    if (placeholder) feedContainer.innerHTML = '';
    feedContainer.insertBefore(buildPostCard(post), feedContainer.firstChild);
  }

  // Card builder
  function buildPostCard(post) {
    const card = document.createElement('article');
    card.className = `post-card glass-panel ${post.is_anonymous ? 'anonymous' : ''}`;
    card.id = `post-${post.id}`;
    
    const isLiked = post.likes.includes(state.user.id);
    const privacyIcon = post.privacy === 'friends' ? 'fa-user-group' : 
                        (post.privacy === 'private' ? 'fa-lock' : 'fa-earth-americas');

    let mediaHTML = '';
    if (post.media_url) {
      if (post.media_type === 'video') {
        mediaHTML = `<div class="post-media"><video src="${post.media_url}" controls></video></div>`;
      } else {
        mediaHTML = `<div class="post-media"><img src="${post.media_url}" alt="Media post"></div>`;
      }
    }

    let avatarHTML = '';
    let authorClickable = !post.is_anonymous;
    
    if (post.is_anonymous) {
      // Silhouette anonymous profile
      avatarHTML = `<div class="avatar-container"><div class="user-avatar default-avatar anonymous-avatar"><i class="fa-solid fa-user-secret"></i></div></div>`;
    } else {
      let src = post.author_avatar ? `src="${post.author_avatar}"` : 'class="user-avatar default-avatar"';
      let dot = state.onlineFriends.has(post.author_id) || post.author_id === state.user.id;
      avatarHTML = `
        <div style="position: relative;">
          <img ${src} alt="Avatar" class="user-avatar">
          <span class="status-indicator ${dot ? 'online' : 'offline'}" data-user-dot="${post.author_id}"></span>
        </div>
      `;
    }

    // Mood Badge
    const moodBadgeHTML = getMoodBadgeHTML(post.author_mood);
    const isAnon = post.is_anonymous;

    card.innerHTML = `
      <div class="post-header">
        <div class="post-author-info" ${authorClickable ? `data-profile-id="${post.author_id}"` : ''}>
          ${avatarHTML}
          <div class="post-author-details">
            <div class="post-author-name-row">
              <span class="post-author-name">${escapeHTML(post.author_name)}</span>
              ${moodBadgeHTML}
            </div>
            <div class="post-metadata">
              <span class="post-time">${formatTimeAgo(post.created_at)}</span>
              ${!isAnon ? `<i class="fa-solid ${privacyIcon} post-privacy-icon" title="${post.privacy}"></i>` : ''}
            </div>
          </div>
        </div>
      </div>
      
      <div class="post-content">${escapeHTML(post.content)}</div>
      ${mediaHTML}
      
      <div class="post-footer">
        <button class="post-action-btn like-btn ${isLiked ? 'liked' : ''}" data-post-id="${post.id}">
          <i class="${isLiked ? 'fa-solid' : 'fa-regular'} fa-heart"></i>
          <span>${isAnon ? 'Support' : 'Likes'} (<span class="like-count">${post.likes.length}</span>)</span>
        </button>
        <button class="post-action-btn comment-trigger-btn" data-post-id="${post.id}">
          <i class="fa-regular fa-comment"></i>
          <span>${isAnon ? 'Reply' : 'Comments'}</span>
        </button>
      </div>
    `;

    // Click author profile
    if (authorClickable) {
      card.querySelector('.post-author-info').addEventListener('click', () => {
        showUserProfile(post.author_id);
      });
    }

    // Like/Support toggle
    card.querySelector('.like-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const postId = btn.getAttribute('data-post-id');
      try {
        const res = await api(`/api/posts/${postId}/like`, 'POST');
        updatePostLikes(postId, res.likes_count, res.liked);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    // Comments trigger
    card.querySelector('.comment-trigger-btn').addEventListener('click', () => {
      openCommentsModal(post.id, isAnon);
    });

    return card;
  }

  function updatePostLikes(postId, count, likedByMe) {
    const card = document.getElementById(`post-${postId}`);
    if (!card) return;

    const likeBtn = card.querySelector('.like-btn');
    const likeCountSpan = card.querySelector('.like-count');
    
    if (likeBtn && likeCountSpan) {
      likeCountSpan.textContent = count;
      if (likedByMe) {
        likeBtn.classList.add('liked');
        likeBtn.querySelector('i').className = 'fa-solid fa-heart';
      } else {
        likeBtn.classList.remove('liked');
        likeBtn.querySelector('i').className = 'fa-regular fa-heart';
      }
    }
  }

  function updatePostAvatarOnlineIndicators(userId, isOnline) {
    document.querySelectorAll(`[data-user-dot="${userId}"]`).forEach(el => {
      el.className = `status-indicator ${isOnline ? 'online' : 'offline'}`;
    });
  }

  function updateUIMoodForUser(userId, mood) {
    // Update any mood badges across visible posts
    const badgeHTML = getMoodBadgeHTML(mood);
    document.querySelectorAll(`[data-profile-id="${userId}"]`).forEach(el => {
      const nameRow = el.querySelector('.post-author-name-row');
      if (nameRow) {
        // Remove existing badge
        const badge = nameRow.querySelector('.user-mood-badge');
        if (badge) badge.remove();
        // Insert new
        if (badgeHTML) {
          nameRow.insertAdjacentHTML('beforeend', badgeHTML);
        }
      }
    });

    // If currently viewing this user's profile tab, update the profile mood badge
    const activeProfileNav = document.getElementById('profile-mood-tag');
    if (activeProfileNav && !activeProfileNav.classList.contains('hide')) {
      const config = moodMap[mood.toLowerCase()];
      if (config) {
        activeProfileNav.className = `user-mood-badge ${config.colorClass}`;
        activeProfileNav.textContent = `${config.emoji} ${config.label}`;
      } else {
        activeProfileNav.className = `user-mood-badge hide`;
      }
    }
  }

  // ==========================================================================
  // Comments / Replies Modal
  // ==========================================================================
  
  let currentCommentPostId = null;

  async function openCommentsModal(postId, isAnon = false) {
    currentCommentPostId = postId;
    const modal = document.getElementById('comments-modal');
    const commentsList = document.getElementById('modal-comments-list');
    const title = document.getElementById('comments-modal-title');
    
    title.textContent = isAnon ? 'Replies' : 'Comments';
    commentsList.innerHTML = `<div class="placeholder-msg"><i class="fa-solid fa-spinner fa-spin"></i> Loading...</div>`;
    modal.classList.remove('hide');

    try {
      const comments = await api(`/api/posts/${postId}/comments`);
      renderCommentsList(comments);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function renderCommentsList(comments) {
    const commentsList = document.getElementById('modal-comments-list');
    if (!commentsList) return;

    if (comments.length === 0) {
      commentsList.innerHTML = `<div class="placeholder-msg">Be the first to reply!</div>`;
      return;
    }

    commentsList.innerHTML = '';
    comments.forEach(comment => {
      const item = document.createElement('div');
      item.className = 'comment-item';
      
      let avatarHTML = `<img src="" alt="Avatar" class="user-avatar default-avatar">`;
      if (comment.author_avatar) {
        avatarHTML = `<img src="${comment.author_avatar}" alt="Avatar" class="user-avatar">`;
      }

      item.innerHTML = `
        ${avatarHTML}
        <div class="comment-body">
          <div>
            <span class="comment-author-name">${escapeHTML(comment.author_name)}</span>
            <span class="comment-text">${escapeHTML(comment.content)}</span>
          </div>
          <span class="comment-time">${formatTimeAgo(comment.created_at)}</span>
        </div>
      `;
      commentsList.appendChild(item);
    });

    commentsList.scrollTop = commentsList.scrollHeight;
  }

  function appendCommentToPost(postId, comment) {
    if (currentCommentPostId === postId) {
      const commentsList = document.getElementById('modal-comments-list');
      const placeholder = commentsList.querySelector('.placeholder-msg');
      if (placeholder) commentsList.innerHTML = '';

      const item = document.createElement('div');
      item.className = 'comment-item';
      
      let avatarHTML = `<img src="" alt="Avatar" class="user-avatar default-avatar">`;
      if (comment.author_avatar) {
        avatarHTML = `<img src="${comment.author_avatar}" alt="Avatar" class="user-avatar">`;
      }

      item.innerHTML = `
        ${avatarHTML}
        <div class="comment-body">
          <div>
            <span class="comment-author-name">${escapeHTML(comment.author_name)}</span>
            <span class="comment-text">${escapeHTML(comment.content)}</span>
          </div>
          <span class="comment-time">${formatTimeAgo(comment.created_at)}</span>
        </div>
      `;
      commentsList.appendChild(item);
      commentsList.scrollTop = commentsList.scrollHeight;
    }
  }

  // Comment submit
  const submitCommentBtn = document.getElementById('modal-comment-submit');
  const commentInput = document.getElementById('modal-comment-input');
  
  if (submitCommentBtn && commentInput) {
    const handleCommentSend = async () => {
      const content = commentInput.value.trim();
      if (!content || !currentCommentPostId) return;

      submitCommentBtn.disabled = true;
      try {
        const comment = await api(`/api/posts/${currentCommentPostId}/comments`, 'POST', { content });
        commentInput.value = '';
        appendCommentToPost(currentCommentPostId, comment);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        submitCommentBtn.disabled = false;
      }
    };

    submitCommentBtn.addEventListener('click', handleCommentSend);
    commentInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') handleCommentSend();
    });
  }

  // ==========================================================================
  // Vibe Match Circular progress list (Screen 3)
  // ==========================================================================

  function renderVibeMatches(matches) {
    const list = document.getElementById('vibe-match-list');
    if (!list) return;

    if (matches.length === 0) {
      list.innerHTML = `<div class="placeholder-msg">Everyone matches you perfectly! There are no other users left.</div>`;
      return;
    }

    list.innerHTML = '';
    matches.forEach(match => {
      const item = document.createElement('div');
      item.className = 'match-card glass-panel';
      
      const targetUser = match.user;
      const pct = match.match_percentage;

      let src = targetUser.avatar ? `src="${targetUser.avatar}"` : 'class="user-avatar default-avatar"';
      let status = targetUser.friend_status; // 'friends', 'pending_sent', 'pending_received', 'none'
      
      let connectBtnHTML = '';
      if (status === 'friends') {
        connectBtnHTML = `<button class="btn btn-sm btn-secondary match-connect-btn" disabled>Connected</button>`;
      } else if (status === 'pending_sent') {
        connectBtnHTML = `<button class="btn btn-sm btn-secondary match-connect-btn" disabled>Requested</button>`;
      } else if (status === 'pending_received') {
        connectBtnHTML = `<button class="btn btn-sm btn-primary match-connect-btn accept-match" data-target-id="${targetUser.id}">Accept</button>`;
      } else {
        connectBtnHTML = `<button class="btn btn-sm btn-primary match-connect-btn request-match" data-target-id="${targetUser.id}">Connect</button>`;
      }

      const moodBadge = getMoodBadgeHTML(targetUser.current_mood);

      item.innerHTML = `
        <div class="match-card-profile">
          <img ${src} alt="Avatar" class="user-avatar">
          <div class="match-profile-details">
            <h4>${escapeHTML(targetUser.display_name)}</h4>
            <div style="display:flex; align-items:center; gap:8px;">
              <span style="font-size:0.8rem; color:var(--text-secondary);">@${escapeHTML(targetUser.username)}</span>
              ${moodBadge}
            </div>
          </div>
        </div>
        
        <div class="match-card-actions">
          <!-- Conic progress ring matching screen 3 -->
          <div class="match-percentage-ring" style="--percent: ${pct}%">
            <span class="match-percentage-value">${pct}%</span>
          </div>
          ${connectBtnHTML}
        </div>
      `;

      // Click profile redirect
      item.querySelector('.match-card-profile').addEventListener('click', () => {
        showUserProfile(targetUser.id);
      });

      // Actions hooks
      const reqBtn = item.querySelector('.request-match');
      if (reqBtn) {
        reqBtn.addEventListener('click', async (e) => {
          const btn = e.currentTarget;
          const receiverId = btn.getAttribute('data-target-id');
          btn.disabled = true;
          try {
            await api('/api/friends/request', 'POST', { receiver_id: receiverId });
            showToast('Friend request sent!', 'success');
            btn.textContent = 'Requested';
            btn.className = 'btn btn-sm btn-secondary';
          } catch(err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      }

      const acceptBtn = item.querySelector('.accept-match');
      if (acceptBtn) {
        acceptBtn.addEventListener('click', async (e) => {
          const btn = e.currentTarget;
          const senderId = btn.getAttribute('data-target-id');
          btn.disabled = true;
          try {
            await api('/api/friends/accept', 'POST', { sender_id: senderId });
            showToast('Connection accepted!', 'success');
            btn.textContent = 'Connected';
            btn.className = 'btn btn-sm btn-secondary';
            loadFriends();
          } catch(err) {
            showToast(err.message, 'error');
            btn.disabled = false;
          }
        });
      }

      list.appendChild(item);
    });
  }

  // ==========================================================================
  // Mood Map Visualizations
  // ==========================================================================

  function renderMoodMap() {
    const statsGrid = document.getElementById('mood-distribution-charts');
    const friendsGrid = document.getElementById('friends-mood-map-grid');
    if (!statsGrid || !friendsGrid) return;

    // Calculate distributions
    const counts = { happy: 0, sad: 0, angry: 0, motivated: 0, relaxed: 0, lonely: 0 };
    let total = 0;
    
    // Add current user mood to graph
    if (state.user && state.user.current_mood && state.user.current_mood !== 'none') {
      const userMood = state.user.current_mood.toLowerCase();
      if (counts.hasOwnProperty(userMood)) {
        counts[userMood]++;
        total++;
      }
    }
    
    state.friends.forEach(f => {
      const mood = f.current_mood ? f.current_mood.toLowerCase() : 'none';
      if (counts.hasOwnProperty(mood)) {
        counts[mood]++;
        total++;
      }
    });

    // Render stats
    statsGrid.innerHTML = '';
    Object.keys(counts).forEach(mood => {
      const count = counts[mood];
      const percent = total > 0 ? Math.round((count / total) * 100) : 0;
      const config = moodMap[mood];

      statsGrid.innerHTML += `
        <div class="mood-dist-col">
          <div class="mood-dist-circle">${config.emoji}</div>
          <span class="mood-dist-label">${config.label}</span>
          <span class="mood-dist-bar" style="opacity: ${count > 0 ? 1 : 0.4}">${percent}%</span>
        </div>
      `;
    });

    // Render friend cards list
    if (state.friends.length === 0) {
      friendsGrid.innerHTML = `<div class="placeholder-msg">You have no connections to show on the mood map. Use Vibe Match to find people!</div>`;
      return;
    }

    friendsGrid.innerHTML = '';
    state.friends.forEach(friend => {
      const card = document.createElement('div');
      card.className = 'friend-mood-card glass-panel';
      
      let src = friend.avatar ? `src="${friend.avatar}"` : 'class="user-avatar default-avatar"';
      const moodBadge = getMoodBadgeHTML(friend.current_mood);
      
      card.innerHTML = `
        <img ${src} alt="Avatar" class="user-avatar">
        <div class="friend-mood-card-info">
          <h4>${escapeHTML(friend.display_name)}</h4>
          ${moodBadge || '<span style="font-size:0.7rem; color:var(--text-muted);">No check-in</span>'}
        </div>
      `;

      card.addEventListener('click', () => {
        showUserProfile(friend.id);
      });
      friendsGrid.appendChild(card);
    });
  }

  // ==========================================================================
  // Connection manager settings listings
  // ==========================================================================

  function renderPendingRequests() {
    const list = document.getElementById('pending-requests-list');
    if (!list) return;

    if (state.pendingRequests.length === 0) {
      list.innerHTML = `<div class="placeholder-msg">No pending requests</div>`;
      return;
    }

    list.innerHTML = '';
    state.pendingRequests.forEach(req => {
      const item = document.createElement('div');
      item.className = 'connection-item';
      
      let src = req.avatar ? `src="${req.avatar}"` : 'class="user-avatar default-avatar"';

      item.innerHTML = `
        <img ${src} alt="Avatar" class="user-avatar">
        <div class="connection-info">
          <strong>${escapeHTML(req.display_name)}</strong>
          <span style="display:block; font-size:0.75rem; color:var(--text-secondary);">@${escapeHTML(req.username)}</span>
        </div>
        <div class="connection-actions">
          <button class="action-icon-btn accept" data-sender-id="${req.id}" title="Accept"><i class="fa-solid fa-check"></i></button>
          <button class="action-icon-btn reject" data-sender-id="${req.id}" title="Ignore"><i class="fa-solid fa-xmark"></i></button>
        </div>
      `;

      item.querySelector('.accept').addEventListener('click', async () => {
        try {
          await api('/api/friends/accept', 'POST', { sender_id: req.id });
          showToast('Friend request accepted!', 'success');
          loadPendingRequests();
          loadFriends();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      item.querySelector('.reject').addEventListener('click', async () => {
        try {
          await api('/api/friends/reject', 'POST', { sender_id: req.id });
          showToast('Friend request ignored.', 'info');
          loadPendingRequests();
        } catch (err) {
          showToast(err.message, 'error');
        }
      });

      list.appendChild(item);
    });
  }

  function updateFriendBadge() {
    // Sync badge indicators if any on support/settings tabs
    const badge = document.getElementById('pending-friends-badge');
    const count = state.pendingRequests.length;
    if (badge) {
      if (count > 0) {
        badge.textContent = count;
        badge.classList.remove('hide');
      } else {
        badge.classList.add('hide');
      }
    }
  }

  // Add friend by username handler
  const sendReqBtn = document.getElementById('send-friend-req-btn');
  const searchInput = document.getElementById('find-friend-username');
  const searchFeedback = document.getElementById('friend-search-result-msg');

  if (sendReqBtn && searchInput) {
    sendReqBtn.addEventListener('click', async () => {
      const username = searchInput.value.trim();
      if (!username) return;

      sendReqBtn.disabled = true;
      searchFeedback.classList.add('hide');

      try {
        await api('/api/friends/request', 'POST', { username });
        searchInput.value = '';
        searchFeedback.textContent = 'Friend request sent successfully!';
        searchFeedback.className = 'search-feedback success';
        searchFeedback.classList.remove('hide');
        showToast('Request sent!', 'success');
      } catch (err) {
        searchFeedback.textContent = err.message;
        searchFeedback.className = 'search-feedback error';
        searchFeedback.classList.remove('hide');
      } finally {
        sendReqBtn.disabled = false;
      }
    });
  }

  // ==========================================================================
  // Direct messages chatboxes (collapsed overlays)
  // ==========================================================================

  function renderOnlineFriends() {
    const container = document.getElementById('online-friends-list');
    if (!container) return;

    const onlineList = state.friends.filter(f => state.onlineFriends.has(f.id));

    if (onlineList.length === 0) {
      container.innerHTML = `<div class="no-online-msg">No friends online right now</div>`;
      return;
    }

    container.innerHTML = '';
    onlineList.forEach(friend => {
      const item = document.createElement('div');
      item.className = 'online-friend-item';
      
      let src = friend.avatar ? `src="${friend.avatar}"` : 'class="user-avatar default-avatar"';
      const moodBadge = getMoodEmoji(friend.current_mood);

      item.innerHTML = `
        <div style="position: relative;">
          <img ${src} alt="Avatar" class="user-avatar">
          <span class="status-indicator online"></span>
        </div>
        <span class="online-friend-name">${escapeHTML(friend.display_name)} ${moodBadge}</span>
      `;

      item.addEventListener('click', () => {
        openChatbox(friend.id);
      });

      container.appendChild(item);
    });
  }

  async function openChatbox(friendId) {
    const chatContainer = document.getElementById('active-chats-container');
    if (!chatContainer) return;

    if (state.activeChats[friendId]) {
      const cb = state.activeChats[friendId].element;
      cb.classList.remove('collapsed');
      cb.querySelector('.chatbox-input-wrapper input').focus();
      return;
    }

    const friend = state.friends.find(f => f.id === friendId);
    if (!friend) return;

    const chatbox = document.createElement('div');
    chatbox.className = 'chatbox';
    chatbox.id = `chatbox-${friendId}`;
    
    const isOnline = state.onlineFriends.has(friendId);

    chatbox.innerHTML = `
      <div class="chatbox-header">
        <div class="chatbox-user-info">
          <span class="status-dot ${isOnline ? 'online' : ''}"></span>
          <span>${escapeHTML(friend.display_name)}</span>
        </div>
        <div class="chatbox-actions">
          <i class="fa-solid fa-minus minimize-chat" style="cursor:pointer;" title="Minimize"></i>
          <i class="fa-solid fa-xmark close-chat" style="cursor:pointer;" title="Close"></i>
        </div>
      </div>
      <div class="chatbox-body">
        <div class="chatbox-messages">
          <div style="text-align:center; padding: 20px 0;"><i class="fa-solid fa-spinner fa-spin"></i></div>
        </div>
        <div class="chatbox-input-wrapper">
          <input type="text" placeholder="Type a message..." required>
          <button class="send-msg-btn"><i class="fa-solid fa-paper-plane"></i></button>
        </div>
      </div>
    `;

    chatContainer.appendChild(chatbox);
    state.activeChats[friendId] = { element: chatbox, collapsed: false };

    const msgArea = chatbox.querySelector('.chatbox-messages');
    const inputEl = chatbox.querySelector('.chatbox-input-wrapper input');
    const sendBtn = chatbox.querySelector('.send-msg-btn');

    chatbox.querySelector('.chatbox-header').addEventListener('click', (e) => {
      if (e.target.classList.contains('close-chat')) return;
      chatbox.classList.toggle('collapsed');
      state.activeChats[friendId].collapsed = chatbox.classList.contains('collapsed');
      
      if (!state.activeChats[friendId].collapsed) {
        api(`/api/chat/${friendId}/read`, 'POST').catch(() => {});
        inputEl.focus();
      }
    });

    chatbox.querySelector('.close-chat').addEventListener('click', () => {
      chatbox.remove();
      delete state.activeChats[friendId];
    });

    const handleSendMsg = async () => {
      const text = inputEl.value.trim();
      if (!text) return;
      inputEl.value = '';
      try {
        await api(`/api/chat/${friendId}/send`, 'POST', { content: text });
      } catch (err) {
        showToast(err.message, 'error');
      }
    };

    sendBtn.addEventListener('click', handleSendMsg);
    inputEl.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') handleSendMsg();
    });

    try {
      const history = await api(`/api/chat/${friendId}`);
      msgArea.innerHTML = '';
      history.forEach(msg => {
        const isSentByMe = msg.sender_id === state.user.id;
        appendChatMessage(friendId, msg, isSentByMe);
      });
      await api(`/api/chat/${friendId}/read`, 'POST');
    } catch(err) {
      msgArea.innerHTML = `<div style="text-align:center; padding:10px; font-size:0.75rem; color:var(--text-muted);">Failed to load chat.</div>`;
    }

    inputEl.focus();
  }

  function appendChatMessage(friendId, msg, isSentByMe) {
    const chatInfo = state.activeChats[friendId];
    if (!chatInfo) return;

    const msgArea = chatInfo.element.querySelector('.chatbox-messages');
    const bubble = document.createElement('div');
    bubble.className = `chat-msg ${isSentByMe ? 'sent' : 'received'}`;
    bubble.innerHTML = `
      ${escapeHTML(msg.content)}
      <span class="chat-time">${new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
    `;

    msgArea.appendChild(bubble);
    msgArea.scrollTop = msgArea.scrollHeight;
  }

  // ==========================================================================
  // Profile View Rendering
  // ==========================================================================

  function renderProfile(profile, posts, isOwnProfile) {
    document.getElementById('profile-view-name').textContent = profile.display_name;
    document.getElementById('profile-view-username').textContent = `@${profile.username}`;
    document.getElementById('profile-view-bio').textContent = profile.bio || "No bio written yet.";
    
    // Privacy setting
    const privacyBadge = document.getElementById('profile-privacy-badge');
    if (profile.is_private) {
      privacyBadge.className = 'privacy-badge private';
      privacyBadge.innerHTML = `<i class="fa-solid fa-lock"></i> Private`;
    } else {
      privacyBadge.className = 'privacy-badge public';
      privacyBadge.innerHTML = `<i class="fa-solid fa-earth-americas"></i> Public`;
    }

    // Mood Badge on Profile header
    const moodBadge = document.getElementById('profile-mood-tag');
    if (moodBadge) {
      const mood = profile.current_mood;
      if (mood && mood !== 'none') {
        const config = moodMap[mood.toLowerCase()];
        if (config) {
          moodBadge.className = `user-mood-badge ${config.colorClass}`;
          moodBadge.textContent = `${config.emoji} ${config.label}`;
          moodBadge.classList.remove('hide');
        } else {
          moodBadge.classList.add('hide');
        }
      } else {
        moodBadge.classList.add('hide');
      }
    }

    const avatarEl = document.getElementById('profile-view-avatar');
    if (profile.avatar) {
      avatarEl.src = profile.avatar;
      avatarEl.classList.remove('default-avatar');
    } else {
      avatarEl.removeAttribute('src');
      avatarEl.classList.add('default-avatar');
    }

    // Connect / Friend requests buttons
    const connectBtn = document.getElementById('profile-connect-btn');
    const editBtn = document.getElementById('edit-profile-btn');
    const avatarUploadLabel = document.getElementById('avatar-edit-label');

    // Stat boxes
    const formatStat = (num) => {
      if (typeof num !== 'number') return num;
      if (num >= 1000) {
        return (num / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
      }
      return num;
    };
    document.getElementById('profile-stat-posts').textContent = formatStat(posts.length);
    // For simplicity, connections shows how many accepted friends
    document.getElementById('profile-stat-connections').textContent = isOwnProfile ? formatStat(state.friends.length) : '—';
    // Sum total likes/supports on their posts
    const totalVibes = posts.reduce((sum, p) => sum + p.likes.length, 0);
    document.getElementById('profile-stat-vibes').textContent = formatStat(totalVibes);

    if (isOwnProfile) {
      editBtn.classList.remove('hide');
      avatarUploadLabel.classList.remove('hide');
      connectBtn.classList.add('hide');
    } else {
      editBtn.classList.add('hide');
      avatarUploadLabel.classList.add('hide');
      connectBtn.classList.remove('hide');

      const status = profile.friend_status;
      const newConnectBtn = connectBtn.cloneNode(true);
      connectBtn.parentNode.replaceChild(newConnectBtn, connectBtn);
      
      if (status === 'friends') {
        newConnectBtn.className = 'btn btn-secondary';
        newConnectBtn.innerHTML = `<i class="fa-solid fa-user-check"></i> Connected`;
        newConnectBtn.addEventListener('click', () => openChatbox(profile.id));
      } else if (status === 'pending_sent') {
        newConnectBtn.className = 'btn btn-secondary';
        newConnectBtn.innerHTML = `<i class="fa-solid fa-user-clock"></i> Requested`;
        newConnectBtn.disabled = true;
      } else if (status === 'pending_received') {
        newConnectBtn.className = 'btn btn-primary';
        newConnectBtn.innerHTML = `<i class="fa-solid fa-user-plus"></i> Accept`;
        newConnectBtn.addEventListener('click', async () => {
          try {
            await api('/api/friends/accept', 'POST', { sender_id: profile.id });
            showToast('Friend request accepted!', 'success');
            showUserProfile(profile.id);
          } catch(err) {
            showToast(err.message, 'error');
          }
        });
      } else {
        newConnectBtn.className = 'btn btn-primary';
        newConnectBtn.innerHTML = `<i class="fa-solid fa-user-plus"></i> Connect`;
        newConnectBtn.addEventListener('click', async () => {
          try {
            await api('/api/friends/request', 'POST', { receiver_id: profile.id });
            showToast('Friend request sent!', 'success');
            showUserProfile(profile.id);
          } catch(err) {
            showToast(err.message, 'error');
          }
        });
      }
    }

    // Profile local posts listing
    const feedContainer = document.getElementById('profile-posts-feed');
    if (!feedContainer) return;

    if (posts.length === 0) {
      if (profile.is_private && !isOwnProfile && profile.friend_status !== 'friends') {
        feedContainer.innerHTML = `
          <div class="feed-placeholder glass-panel">
            <i class="fa-solid fa-user-lock"></i>
            <p>This profile is private. Connect to see updates.</p>
          </div>
        `;
      } else {
        feedContainer.innerHTML = `
          <div class="feed-placeholder glass-panel">
            <i class="fa-solid fa-box-open"></i>
            <p>No posts shared yet.</p>
          </div>
        `;
      }
      return;
    }

    feedContainer.innerHTML = '';
    posts.forEach(post => {
      feedContainer.appendChild(buildPostCard(post));
    });
  }

  function showProfileLoader() {
    const feedContainer = document.getElementById('profile-posts-feed');
    if (feedContainer) {
      feedContainer.innerHTML = `
        <div class="feed-placeholder glass-panel"><i class="fa-solid fa-spinner fa-spin"></i><p>Loading vibes...</p></div>
      `;
    }
  }

  // Upload Avatar
  const avatarUpload = document.getElementById('profile-avatar-upload');
  if (avatarUpload) {
    avatarUpload.addEventListener('change', async () => {
      const file = avatarUpload.files[0];
      if (!file) return;

      const formData = new FormData();
      formData.append('avatar', file);

      showToast('Uploading avatar...', 'info');
      try {
        const user = await api('/api/users/avatar', 'POST', formData, true);
        state.user = user;
        showAppScreen();
        showUserProfile(user.id);
        showToast('Avatar updated successfully!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  // Profile Edit modal
  const editProfileForm = document.getElementById('edit-profile-form');
  const editProfileModal = document.getElementById('edit-profile-modal');
  
  if (editProfileForm) {
    editProfileForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const display_name = document.getElementById('edit-display-name').value.trim();
      const bio = document.getElementById('edit-bio').value.trim();
      const is_private = document.getElementById('edit-is-private').checked;

      try {
        const user = await api('/api/users/profile', 'PUT', { display_name, bio, is_private });
        state.user = user;
        editProfileModal.classList.add('hide');
        showAppScreen();
        showUserProfile(user.id);
        showToast('Profile updated!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  const editProfileBtn = document.getElementById('edit-profile-btn');
  if (editProfileBtn) {
    editProfileBtn.addEventListener('click', () => {
      document.getElementById('edit-display-name').value = state.user.display_name;
      document.getElementById('edit-bio').value = state.user.bio || '';
      document.getElementById('edit-is-private').checked = state.user.is_private;
      editProfileModal.classList.remove('hide');
    });
  }

  // ==========================================================================
  // Notifications listings
  // ==========================================================================

  function renderNotifications(notifs) {
    const list = document.getElementById('notifications-list');
    const badge = document.getElementById('header-notif-dot');
    if (!list) return;

    const unreadCount = notifs.filter(n => !n.read).length;
    if (badge) {
      if (unreadCount > 0) badge.classList.remove('hide');
      else badge.classList.add('hide');
    }

    if (notifs.length === 0) {
      list.innerHTML = `<div class="placeholder-msg">No notifications yet.</div>`;
      return;
    }

    list.innerHTML = '';
    notifs.forEach(n => {
      const item = document.createElement('div');
      item.className = `notification-item ${n.read ? '' : 'unread'}`;
      
      let src = n.sender_avatar ? `src="${n.sender_avatar}"` : 'class="user-avatar default-avatar"';

      let text = '';
      let icon = '';
      if (n.type === 'like') {
        text = n.is_anonymous ? `<strong>${escapeHTML(n.sender_name)}</strong> supported your anonymous vibe post.` : `<strong>${escapeHTML(n.sender_name)}</strong> liked your vibe post.`;
        icon = `<i class="fa-solid fa-heart notification-icon like"></i>`;
      } else if (n.type === 'comment') {
        text = n.is_anonymous ? `<strong>${escapeHTML(n.sender_name)}</strong> replied to your anonymous post.` : `<strong>${escapeHTML(n.sender_name)}</strong> commented on your vibe post.`;
        icon = `<i class="fa-solid fa-comment notification-icon comment"></i>`;
      } else if (n.type === 'friend_request') {
        text = `<strong>${escapeHTML(n.sender_name)}</strong> sent you a friend request.`;
        icon = `<i class="fa-solid fa-user-clock notification-icon request"></i>`;
      } else if (n.type === 'friend_accept') {
        text = `<strong>${escapeHTML(n.sender_name)}</strong> accepted your friend request!`;
        icon = `<i class="fa-solid fa-user-check notification-icon accept"></i>`;
      }

      item.innerHTML = `
        <img ${src} alt="Avatar" class="user-avatar">
        <div class="notification-text-box">
          <p>${text}</p>
          <span class="notification-time">${formatTimeAgo(n.created_at)}</span>
        </div>
        <div>${icon}</div>
      `;

      item.addEventListener('click', () => {
        if (n.type === 'like' || n.type === 'comment') {
          // Open comments modal (for support or regular posts)
          // We can check if the related post is anonymous on the backend, or just open comments modal directly
          openCommentsModal(n.related_id);
        } else if (n.type === 'friend_request' || n.type === 'friend_accept') {
          showUserProfile(n.sender_id);
        }
      });

      list.appendChild(item);
    });
  }

  const clearNotifBtn = document.getElementById('clear-notifications-btn');
  if (clearNotifBtn) {
    clearNotifBtn.addEventListener('click', async () => {
      try {
        await api('/api/notifications/read', 'POST');
        loadNotifications();
        showToast('All notifications cleared', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
  }

  // ==========================================================================
  // Modal Closers
  // ==========================================================================
  
  document.querySelectorAll('.close-modal-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const modalId = btn.getAttribute('data-modal');
      const modal = document.getElementById(modalId);
      if (modal) {
        modal.classList.add('hide');
        if (modalId === 'comments-modal') {
          currentCommentPostId = null;
        }
      }
    });
  });

  document.querySelectorAll('.modal-overlay').forEach(overlay => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        overlay.classList.add('hide');
        if (overlay.id === 'comments-modal') {
          currentCommentPostId = null;
        }
      }
    });
  });

  // Export Interfaces
  return {
    showToast,
    getMoodEmoji,
    syncActiveMoodCheckin,
    renderFeed,
    showFeedLoader,
    renderAnonymousFeed,
    showAnonFeedLoader,
    prependPostToFeed,
    prependPostToAnonFeed,
    updatePostLikes,
    updatePostAvatarOnlineIndicators,
    updateUIMoodForUser,
    appendCommentToPost,
    renderVibeMatches,
    renderMoodMap,
    renderPendingRequests,
    updateFriendBadge,
    renderOnlineFriends,
    openChatbox,
    appendChatMessage,
    renderProfile,
    showProfileLoader,
    renderNotifications
  };

})();
