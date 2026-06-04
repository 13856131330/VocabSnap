/**
 * VocabSnap - Background Service Worker
 * Handles message routing between content script and local server.
 * Translation is done directly by the content script via DeepSeek API.
 */

const DEFAULT_SERVER_URL = 'http://127.0.0.1:3456';
const TOKEN_HEADER = 'x-vocabsnap-token';

// ============ Settings ============

async function getSyncSettings() {
  return chrome.storage.sync.get({ serverUrl: DEFAULT_SERVER_URL });
}

async function getLocalSettings() {
  return chrome.storage.local.get({ serverToken: '' });
}

async function getAllSettings() {
  const syncSettings = await getSyncSettings();
  const localSettings = await getLocalSettings();

  return {
    serverUrl: syncSettings.serverUrl || DEFAULT_SERVER_URL,
    serverToken: localSettings.serverToken || ''
  };
}

function isLocalServerUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  } catch {
    return false;
  }
}

function buildVocabUrl(serverUrl, serverToken) {
  const url = new URL('/vocab', serverUrl);
  if (serverToken) {
    url.hash = `token=${encodeURIComponent(serverToken)}`;
  }
  return url.toString();
}

async function openVocabPage() {
  const settings = await getAllSettings();

  if (!isLocalServerUrl(settings.serverUrl)) {
    chrome.runtime.openOptionsPage();
    return;
  }

  chrome.tabs.create({ url: buildVocabUrl(settings.serverUrl, settings.serverToken) });
}

async function requestLocalApi(path, options = {}) {
  const settings = await getAllSettings();

  if (!isLocalServerUrl(settings.serverUrl)) {
    throw new Error('Only localhost server addresses are allowed');
  }

  if (!settings.serverToken) {
    throw new Error('Please configure the server access token first');
  }

  const url = new URL(path, settings.serverUrl);
  const headers = new Headers(options.headers || {});
  headers.set(TOKEN_HEADER, settings.serverToken);

  if (options.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response;
  try {
    response = await fetch(url.toString(), {
      ...options,
      headers
    });
  } catch {
    throw new Error('Local server is not running or unreachable');
  }

  const data = await response.json().catch(() => ({}));

  if (response.status === 401) {
    throw new Error('Invalid server access token');
  }

  if (response.status === 403) {
    throw new Error('Server rejected the request');
  }

  if (!response.ok) {
    throw new Error(data.error || `HTTP ${response.status}`);
  }

  return data;
}

function sendSuccess(sendResponse, data) {
  sendResponse({ success: true, data });
}

function sendFailure(sendResponse, error) {
  sendResponse({ success: false, error: error.message || 'Request failed' });
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message?.type) {
    return false;
  }

  (async () => {
    try {
      if (message.type === 'save-vocab') {
        const payload = message.payload || {};
        const data = await requestLocalApi('/api/vocab', {
          method: 'POST',
          body: JSON.stringify({
            word: payload.word || '',
            translation: payload.translation || '',
            url: payload.url || '',
            title: payload.title || ''
          })
        });
        sendSuccess(sendResponse, data);
        return;
      }

      if (message.type === 'get-vocab') {
        const data = await requestLocalApi('/api/vocab');
        sendSuccess(sendResponse, data);
        return;
      }

      if (message.type === 'delete-vocab') {
        const index = Number.parseInt(message.payload?.index, 10);
        if (!Number.isInteger(index) || index < 0) {
          throw new Error('Invalid index');
        }

        const data = await requestLocalApi(`/api/vocab/${index}`, {
          method: 'DELETE'
        });
        sendSuccess(sendResponse, data);
        return;
      }

      if (message.type === 'health-check') {
        const data = await requestLocalApi('/health');
        sendSuccess(sendResponse, data);
        return;
      }

      sendFailure(sendResponse, new Error('Unsupported message type'));
    } catch (error) {
      sendFailure(sendResponse, error);
    }
  })();

  return true;
});

// ============ Keyboard Shortcuts ============

chrome.commands.onCommand.addListener(async (command) => {
  if (command === 'open-vocab') {
    await openVocabPage();
  }
});

// ============ Extension Icon Click ============

chrome.action.onClicked.addListener(async () => {
  await openVocabPage();
});

// ============ First Install ============

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.runtime.openOptionsPage();
  }
});
