/**
 * VocabSnap - Settings page logic
 */

const DEFAULT_MODEL = 'deepseek-v4-flash';
const DEFAULT_SERVER_URL = 'http://127.0.0.1:3456';
const MIN_TOKEN_LENGTH = 16;

const apiKeyInput = document.getElementById('apiKey');
const modelSelect = document.getElementById('model');
const serverUrlInput = document.getElementById('serverUrl');
const serverTokenInput = document.getElementById('serverToken');
const autoSaveCheckbox = document.getElementById('autoSave');
const sentenceModeCheckbox = document.getElementById('sentenceModeEnabled');
const saveBtn = document.getElementById('saveBtn');
const testBtn = document.getElementById('testBtn');
const statusEl = document.getElementById('status');

init();

async function init() {
  await loadSettings();
  saveBtn.addEventListener('click', saveSettings);
  testBtn.addEventListener('click', testConnections);
}

async function loadSettings() {
  const syncSettings = await chrome.storage.sync.get({
    model: DEFAULT_MODEL,
    serverUrl: DEFAULT_SERVER_URL,
    autoSave: true,
    sentenceModeEnabled: true
  });
  const localSettings = await chrome.storage.local.get({
    apiKey: '',
    serverToken: ''
  });

  apiKeyInput.value = localSettings.apiKey || '';
  serverTokenInput.value = localSettings.serverToken || '';
  modelSelect.value = syncSettings.model || DEFAULT_MODEL;
  serverUrlInput.value = syncSettings.serverUrl || DEFAULT_SERVER_URL;
  autoSaveCheckbox.checked = Boolean(syncSettings.autoSave);
  sentenceModeCheckbox.checked = syncSettings.sentenceModeEnabled !== false;
}

async function saveSettings() {
  const apiKey = apiKeyInput.value.trim();
  const serverToken = serverTokenInput.value.trim();
  const serverUrl = normalizeServerUrl(serverUrlInput.value.trim() || DEFAULT_SERVER_URL);

  if (!serverUrl) {
    showStatus('❌ Server URL must be localhost or 127.0.0.1', 'error');
    return;
  }

  if (serverToken && serverToken.length < MIN_TOKEN_LENGTH) {
    showStatus(`❌ Server token must be at least ${MIN_TOKEN_LENGTH} characters`, 'error');
    return;
  }

  await chrome.storage.sync.set({
    model: modelSelect.value || DEFAULT_MODEL,
    serverUrl,
    autoSave: autoSaveCheckbox.checked,
    sentenceModeEnabled: sentenceModeCheckbox.checked
  });

  await chrome.storage.local.set({
    apiKey,
    serverToken
  });

  serverUrlInput.value = serverUrl;
  showStatus('✅ Settings saved. API key and token are stored locally in your browser.', 'success');
}

async function testConnections() {
  const apiKey = apiKeyInput.value.trim();
  const serverToken = serverTokenInput.value.trim();
  const serverUrl = normalizeServerUrl(serverUrlInput.value.trim() || DEFAULT_SERVER_URL);

  if (!apiKey) {
    showStatus('❌ Please enter your API key first', 'error');
    return;
  }

  if (!serverUrl) {
    showStatus('❌ Server URL must be localhost or 127.0.0.1', 'error');
    return;
  }

  if (!serverToken || serverToken.length < MIN_TOKEN_LENGTH) {
    showStatus(`❌ Please enter a server token (at least ${MIN_TOKEN_LENGTH} characters)`, 'error');
    return;
  }

  showStatus('⏳ Testing DeepSeek API and local server...', 'success');

  try {
    await testDeepSeek(apiKey, modelSelect.value || DEFAULT_MODEL);
  } catch (err) {
    showStatus(`❌ DeepSeek API error: ${err.message}`, 'error');
    return;
  }

  try {
    await testLocalServer(serverUrl, serverToken);
    showStatus('✅ Both DeepSeek API and local server connected successfully', 'success');
  } catch (err) {
    showStatus(`⚠️ Local server check failed: ${err.message}`, 'error');
  }
}

async function testDeepSeek(apiKey, model) {
  const response = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: 'hello' }],
      max_tokens: 10
    })
  });

  if (!response.ok) {
    const err = await response.json().catch(() => ({}));
    throw new Error(err.error?.message || `HTTP ${response.status}`);
  }
}

async function testLocalServer(serverUrl, serverToken) {
  const healthResponse = await fetch(`${serverUrl}/health`);
  if (!healthResponse.ok) {
    throw new Error('Server not running. Start it with: npm start');
  }

  const healthData = await healthResponse.json().catch(() => ({}));
  if (!healthData.tokenConfigured) {
    throw new Error('VSNAP_TOKEN not configured in server .env file');
  }

  const response = await fetch(`${serverUrl}/api/vocab`, {
    method: 'GET',
    headers: {
      'x-vocabsnap-token': serverToken
    }
  });

  if (response.status === 401) {
    throw new Error('Invalid token. Must match VSNAP_TOKEN in .env');
  }

  if (response.status === 403) {
    throw new Error('Request origin not allowed by server');
  }

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
}

function normalizeServerUrl(value) {
  try {
    const url = new URL(value);
    const isLocalHost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (!isLocalHost) return '';
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return '';
    url.pathname = '';
    url.search = '';
    url.hash = '';
    return url.toString().replace(/\/$/, '');
  } catch {
    return '';
  }
}

function showStatus(message, type) {
  statusEl.textContent = message;
  statusEl.className = `status ${type}`;
}
