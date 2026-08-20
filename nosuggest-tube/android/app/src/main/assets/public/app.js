/**
 * FocusTube
 *
 * Design goal: avoid every failure mode that breaks FreeTube/NewPipe/Invidious right now.
 *  - Feed data comes from YouTube's own public RSS feeds (no scraping, no bot-detection fights).
 *  - Playback happens inside YouTube's OFFICIAL embedded iframe player — the same one every
 *    website uses to embed a YouTube video. That means no stream extraction, no SABR handling,
 *    no format negotiation, no botguard tokens. YouTube serves the video exactly like it would
 *    to any other website embedding it. This is the same approach NoSuggest uses.
 *  - Trade-off: since it's the real YouTube player, ads can appear inside the player itself
 *    (this app cannot strip them, unlike FreeTube's approach). What you get in exchange is
 *    something that isn't fighting YouTube's anti-bot systems, so it shouldn't randomly break.
 *
 * Storage: localStorage for now (subscriptions, PIN hash, lock setting).
 * On native Android (via Capacitor), CapacitorHttp is enabled in capacitor.config.json so
 * fetch() calls are routed through native networking and are not subject to WebView CORS
 * restrictions — this is what allows fetching YouTube's RSS feeds directly.
 */

const STORAGE_KEYS = {
  channels: 'ft_channels',       // [{id, name, thumbnail}]
  pinHash: 'ft_pin_hash',
  lockEnabled: 'ft_lock_enabled'
};

// ---------- Utilities ----------

function loadChannels() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS.channels) || '[]');
  } catch {
    return [];
  }
}

function saveChannels(channels) {
  localStorage.setItem(STORAGE_KEYS.channels, JSON.stringify(channels));
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function isLockEnabled() {
  return localStorage.getItem(STORAGE_KEYS.lockEnabled) === '1';
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ---------- Resolving a channel input (URL / @handle / raw ID) to a channel ID ----------

async function resolveChannelId(input) {
  input = input.trim();

  // Already a raw channel ID (starts with UC, 24 chars)
  if (/^UC[\w-]{22}$/.test(input)) {
    return input;
  }

  // Build a channel page URL to resolve from, whatever form was given
  let url;
  if (/^https?:\/\//.test(input)) {
    url = input;
  } else if (input.startsWith('@')) {
    url = `https://www.youtube.com/${input}`;
  } else {
    url = `https://www.youtube.com/@${input}`;
  }

  const res = await fetch(url, { headers: { 'Accept-Language': 'en-US' } });
  if (!res.ok) throw new Error('Could not load that channel page');
  const html = await res.text();

  const match = html.match(/"channelId":"(UC[\w-]{22})"/) || html.match(/itemprop="channelId" content="(UC[\w-]{22})"/);
  if (!match) throw new Error('Could not find a channel ID on that page');
  return match[1];
}

async function fetchChannelMeta(channelId) {
  // The RSS feed itself contains the channel name, so we pull it from there directly
  // to avoid a second request.
  const feed = await fetchChannelFeedXml(channelId);
  const nameMatch = feed.match(/<author>\s*<name>(.*?)<\/name>/s);
  return {
    id: channelId,
    name: nameMatch ? decodeXmlEntities(nameMatch[1]) : channelId,
    thumbnail: `https://yt3.googleusercontent.com/ytc/${channelId}=s88`
  };
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

// ---------- Fetching + parsing each channel's RSS feed ----------

async function fetchChannelFeedXml(channelId) {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`);
  if (!res.ok) throw new Error(`Feed request failed for ${channelId}`);
  return await res.text();
}

function parseFeedEntries(xmlText, channelName) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'text/xml');
  const entries = Array.from(doc.getElementsByTagName('entry'));

  return entries.map(entry => {
    const videoId = entry.getElementsByTagName('yt:videoId')[0]?.textContent;
    const title = entry.getElementsByTagName('title')[0]?.textContent || '';
    const published = entry.getElementsByTagName('published')[0]?.textContent || '';
    const thumb = entry.getElementsByTagName('media:thumbnail')[0]?.getAttribute('url')
      || `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;

    return {
      videoId,
      title,
      channelName,
      published,
      thumbnail: thumb
    };
  }).filter(e => !!e.videoId);
}

// ---------- Feed rendering ----------

async function refreshFeed() {
  const channels = loadChannels();
  const feedEl = document.getElementById('feed');
  const emptyEl = document.getElementById('emptyState');

  if (channels.length === 0) {
    feedEl.innerHTML = '';
    emptyEl.style.display = 'block';
    return;
  }
  emptyEl.style.display = 'none';
  feedEl.innerHTML = '<p style="color:var(--muted);padding:20px 8px;">Loading your subscriptions…</p>';

  const results = await Promise.allSettled(
    channels.map(async ch => {
      const xml = await fetchChannelFeedXml(ch.id);
      return parseFeedEntries(xml, ch.name);
    })
  );

  let allVideos = [];
  results.forEach(r => {
    if (r.status === 'fulfilled') allVideos = allVideos.concat(r.value);
  });

  // Newest first, purely chronological — no algorithm, no ranking
  allVideos.sort((a, b) => new Date(b.published) - new Date(a.published));

  renderFeed(allVideos);
}

function renderFeed(videos) {
  const feedEl = document.getElementById('feed');
  if (videos.length === 0) {
    feedEl.innerHTML = '<p style="color:var(--muted);padding:20px 8px;">No videos found yet.</p>';
    return;
  }

  feedEl.innerHTML = videos.map(v => `
    <div class="video-card" data-id="${v.videoId}" data-title="${escapeHtml(v.title)}" data-channel="${escapeHtml(v.channelName)}">
      <img src="${v.thumbnail}" loading="lazy" alt="">
      <div class="video-meta">
        <p class="video-title">${escapeHtml(v.title)}</p>
        <p class="video-channel">${escapeHtml(v.channelName)}</p>
        <p class="video-date">${formatDate(v.published)}</p>
      </div>
    </div>
  `).join('');

  feedEl.querySelectorAll('.video-card').forEach(card => {
    card.addEventListener('click', () => {
      openPlayer(card.dataset.id, card.dataset.title, card.dataset.channel);
    });
  });
}

function formatDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const days = Math.floor((now - d) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return d.toLocaleDateString();
}

// ---------- Player (official YouTube embed — no extraction, no SABR) ----------

function openPlayer(videoId, title, channel) {
  const modal = document.getElementById('playerModal');
  const frame = document.getElementById('playerFrame');
  document.getElementById('playerTitle').textContent = title;
  document.getElementById('playerChannel').textContent = channel;

  // Official embedded player endpoint — YouTube serves this exactly like it would
  // to any other website. No stream extraction happens on-device at all.
  frame.src = `https://www.youtube.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0`;
  modal.classList.add('open');
}

function closePlayer() {
  const modal = document.getElementById('playerModal');
  const frame = document.getElementById('playerFrame');
  frame.src = ''; // stop playback
  modal.classList.remove('open');
}

// ---------- Settings modal + subscription management ----------

function openSettingsUnlocked() {
  renderChannelList();
  document.getElementById('settingsModal').classList.add('open');
}

function renderChannelList() {
  const channels = loadChannels();
  const listEl = document.getElementById('channelList');
  if (channels.length === 0) {
    listEl.innerHTML = '<p style="color:var(--muted);font-size:13px;">No channels added yet.</p>';
    return;
  }
  listEl.innerHTML = channels.map(ch => `
    <div class="chan-item" data-id="${ch.id}">
      <span>${escapeHtml(ch.name)}</span>
      <button class="remove-chan">Remove</button>
    </div>
  `).join('');

  listEl.querySelectorAll('.remove-chan').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = e.target.closest('.chan-item').dataset.id;
      const channels = loadChannels().filter(c => c.id !== id);
      saveChannels(channels);
      renderChannelList();
      refreshFeed();
    });
  });
}

async function addChannel() {
  const input = document.getElementById('channelInput');
  const value = input.value.trim();
  if (!value) return;

  try {
    const id = await resolveChannelId(value);
    const channels = loadChannels();
    if (channels.some(c => c.id === id)) {
      input.value = '';
      return;
    }
    const meta = await fetchChannelMeta(id);
    channels.push(meta);
    saveChannels(channels);
    input.value = '';
    renderChannelList();
    refreshFeed();
  } catch (err) {
    alert('Could not add that channel: ' + err.message);
  }
}

// ---------- PIN lock ----------

let pinResolveCallback = null;

function requestPin(promptText) {
  return new Promise((resolve) => {
    pinResolveCallback = resolve;
    document.getElementById('pinPrompt').textContent = promptText;
    document.getElementById('pinInput').value = '';
    document.getElementById('pinError').textContent = '';
    document.getElementById('pinScreen').classList.add('open');
    document.getElementById('pinInput').focus();
  });
}

async function checkPin(entered) {
  const storedHash = localStorage.getItem(STORAGE_KEYS.pinHash);
  if (!storedHash) return true; // no PIN set yet
  const enteredHash = await sha256(entered);
  return enteredHash === storedHash;
}

async function setPin(newPin) {
  const hash = await sha256(newPin);
  localStorage.setItem(STORAGE_KEYS.pinHash, hash);
}

// ---------- Wiring everything up ----------

document.addEventListener('DOMContentLoaded', () => {
  refreshFeed();

  document.getElementById('openSettingsBtn').addEventListener('click', async () => {
    if (isLockEnabled() && localStorage.getItem(STORAGE_KEYS.pinHash)) {
      const entered = await requestPin('Enter PIN to open Settings');
      if (entered === null) return; // cancelled
      const ok = await checkPin(entered);
      if (!ok) {
        document.getElementById('pinError').textContent = 'Incorrect PIN';
        return;
      }
      document.getElementById('pinScreen').classList.remove('open');
    }
    openSettingsUnlocked();
  });

  document.getElementById('emptyAddBtn').addEventListener('click', () => {
    document.getElementById('openSettingsBtn').click();
  });

  document.getElementById('closeSettingsBtn').addEventListener('click', () => {
    document.getElementById('settingsModal').classList.remove('open');
  });

  document.getElementById('addChannelBtn').addEventListener('click', addChannel);
  document.getElementById('channelInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addChannel();
  });

  document.getElementById('playerClose').addEventListener('click', closePlayer);

  document.getElementById('changePinBtn').addEventListener('click', async () => {
    const current = localStorage.getItem(STORAGE_KEYS.pinHash);
    if (current) {
      const entered = await requestPin('Enter current PIN');
      if (entered === null) return;
      const ok = await checkPin(entered);
      if (!ok) {
        document.getElementById('pinError').textContent = 'Incorrect PIN';
        return;
      }
      document.getElementById('pinScreen').classList.remove('open');
    }
    const newPin = await requestPin('Set a new PIN');
    if (newPin === null) return;
    document.getElementById('pinScreen').classList.remove('open');
    await setPin(newPin);
    alert('PIN updated.');
  });

  document.getElementById('setLockBtn').addEventListener('click', async () => {
    if (!localStorage.getItem(STORAGE_KEYS.pinHash)) {
      const newPin = await requestPin('Set a PIN first');
      if (newPin === null) return;
      document.getElementById('pinScreen').classList.remove('open');
      await setPin(newPin);
    }
    const enabled = isLockEnabled();
    localStorage.setItem(STORAGE_KEYS.lockEnabled, enabled ? '0' : '1');
    alert(enabled ? 'PIN lock disabled.' : 'PIN lock enabled. Settings will now require your PIN.');
  });

  document.getElementById('pinCancel').addEventListener('click', () => {
    document.getElementById('pinScreen').classList.remove('open');
    if (pinResolveCallback) pinResolveCallback(null);
  });

  document.getElementById('pinInput').addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') {
      const val = document.getElementById('pinInput').value.trim();
      if (!val) return;
      document.getElementById('pinScreen').classList.remove('open');
      if (pinResolveCallback) pinResolveCallback(val);
    }
  });
});
