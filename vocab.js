/**
 * VocabSnap - Vocabulary Review Page Logic
 */

const DEFAULT_SERVER_URL = 'http://127.0.0.1:3456';
const TOKEN_STORAGE_KEY = 'vocabsnap_server_token';
const TOKEN_HEADER = 'x-vocabsnap-token';
const LIBRARY_PAGE_SIZE = 10;

const wordCountEl = document.getElementById('wordCount');
const searchInput = document.getElementById('searchInput');
const clearSearchBtn = document.getElementById('clearSearch');
const wordListEl = document.getElementById('wordList');
const loadingEl = document.getElementById('loading');
const errorBoxEl = document.getElementById('errorBox');
const errorTextEl = document.getElementById('errorText');
const emptyStateEl = document.getElementById('emptyState');
const noResultsEl = document.getElementById('noResults');
const exportBtn = document.getElementById('exportBtn');
const settingsBtn = document.getElementById('settingsBtn');
const retryBtn = document.getElementById('retryBtn');
const reviewLayoutEl = document.getElementById('reviewLayout');
const libraryPanelEl = document.getElementById('libraryPanel');
const noReviewStateEl = document.getElementById('noReviewState');
const reviewCardEl = document.getElementById('reviewCard');
const reviewHintEl = document.getElementById('reviewHint');
const dueCountEl = document.getElementById('dueCount');
const completedCountEl = document.getElementById('completedCount');
const hardCountEl = document.getElementById('hardCount');
const masteryRateEl = document.getElementById('masteryRate');
const progressTextEl = document.getElementById('progressText');
const progressBarEl = document.getElementById('progressBar');
const sessionCorrectEl = document.getElementById('sessionCorrect');
const sessionWrongEl = document.getElementById('sessionWrong');
const queueStatusEl = document.getElementById('queueStatus');
const filterChipsEl = document.getElementById('filterChips');
const libraryPaginationEl = document.getElementById('libraryPagination');
const paginationInfoEl = document.getElementById('paginationInfo');
const paginationControlsEl = document.getElementById('paginationControls');
const translatorInputEl = document.getElementById('translatorInput');
const translatorSubmitEl = document.getElementById('translatorSubmit');
const translatorClearEl = document.getElementById('translatorClear');
const translatorSaveEl = document.getElementById('translatorSave');
const translatorModeEl = document.getElementById('translatorMode');
const translatorResultTitleEl = document.getElementById('translatorResultTitle');
const translatorResultBadgeEl = document.getElementById('translatorResultBadge');
const translatorResultBodyEl = document.getElementById('translatorResultBody');
const translatorStatusEl = document.getElementById('translatorStatus');

let allVocab = [];
let reviewQueue = [];
let currentReviewId = '';
let activeFilter = 'all';
let currentLibraryPage = 1;
let revealedDefinition = false;
let serverUrl = getInitialServerUrl();
let serverToken = '';
let sessionStats = {
  completed: 0,
  correct: 0,
  wrong: 0
};
let translatorState = {
  text: '',
  normalizedText: '',
  type: 'idle',
  translation: '',
  loading: false,
  saved: false
};

init();

async function init() {
  hydrateServerToken();
  await loadSettings();
  bindEvents();
  resetTranslatorState();
  await loadVocab();
}

async function loadSettings() {
  if (typeof chrome !== 'undefined' && chrome.storage) {
    const syncSettings = await new Promise(resolve => {
      chrome.storage.sync.get({ serverUrl: serverUrl || DEFAULT_SERVER_URL }, resolve);
    });
    const localSettings = await new Promise(resolve => {
      chrome.storage.local.get({ serverToken: serverToken || '' }, resolve);
    });

    serverUrl = normalizeLocalServerUrl(syncSettings.serverUrl || serverUrl || DEFAULT_SERVER_URL) || serverUrl;
    serverToken = localSettings.serverToken || serverToken;
  }
}

async function loadVocab() {
  showLoading();

  try {
    const data = canUseExtensionMessaging()
      ? await sendMessage('get-vocab')
      : await requestLocalApi('/api/vocab');

    allVocab = normalizeVocab(data.vocab || []);
    reviewQueue = buildReviewQueue(allVocab);
    currentReviewId = reviewQueue[0]?.id || '';
    revealedDefinition = false;
    sessionStats = { completed: 0, correct: 0, wrong: 0 };

    hideLoading();
    renderApp();
  } catch (err) {
    hideLoading();
    showError(err.message);
  }
}

function normalizeVocab(vocab) {
  return vocab.map((item, index) => {
    const review = ensureReviewState(item.review);
    return {
      ...item,
      review,
      _index: index,
      _wordLower: String(item.word || '').toLowerCase(),
      _translationLower: String(item.translation || '').toLowerCase(),
      _titleLower: String(item.title || '').toLowerCase(),
      _addedAtTs: parseDateTime(item.addedAt)?.getTime() || 0,
      _nextReviewTs: parseDateTime(review.nextReviewAt)?.getTime() || 0
    };
  });
}

function ensureReviewState(review) {
  const raw = review && typeof review === 'object' ? review : {};
  return {
    totalReviews: toNonNegativeNumber(raw.totalReviews),
    correctCount: toNonNegativeNumber(raw.correctCount),
    wrongCount: toNonNegativeNumber(raw.wrongCount),
    streak: toNonNegativeNumber(raw.streak),
    lastReviewedAt: String(raw.lastReviewedAt || '').trim(),
    nextReviewAt: String(raw.nextReviewAt || '').trim(),
    lastResult: raw.lastResult === 'correct' || raw.lastResult === 'wrong' ? raw.lastResult : '',
    masteryLevel: normalizeMasteryLevel(raw.masteryLevel, raw)
  };
}

function toNonNegativeNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function normalizeMasteryLevel(level, raw) {
  if (['new', 'learning', 'familiar', 'weak'].includes(level)) return level;
  const review = {
    totalReviews: toNonNegativeNumber(raw?.totalReviews),
    correctCount: toNonNegativeNumber(raw?.correctCount),
    wrongCount: toNonNegativeNumber(raw?.wrongCount),
    streak: toNonNegativeNumber(raw?.streak),
    lastResult: raw?.lastResult
  };

  if (review.totalReviews === 0) return 'new';
  if (review.lastResult === 'wrong' || review.wrongCount >= 3) return 'weak';
  if (review.streak >= 4 || review.correctCount >= 6) return 'familiar';
  return 'learning';
}

function buildReviewQueue(vocab, now = Date.now()) {
  return vocab
    .filter(item => isDueForReview(item, now))
    .sort((a, b) => computeReviewPriority(b, now) - computeReviewPriority(a, now));
}

function isDueForReview(item, now = Date.now()) {
  const review = item.review || ensureReviewState();
  if (review.totalReviews === 0) return true;
  if (!item._nextReviewTs) return true;
  return item._nextReviewTs <= now;
}

function computeReviewPriority(item, now = Date.now()) {
  const review = item.review;
  let score = 0;

  if (review.wrongCount > 0) score += 1000 + review.wrongCount * 120;
  if (review.totalReviews === 0) score += 720;
  if (review.lastResult === 'wrong') score += 160;
  if (item._nextReviewTs > 0 && item._nextReviewTs <= now) {
    const overdueHours = Math.min(240, Math.floor((now - item._nextReviewTs) / (1000 * 60 * 60)));
    score += 220 + overdueHours;
  }
  score += Math.max(0, 50 - review.streak * 10);
  score += Math.floor(item._addedAtTs / (1000 * 60 * 60 * 24));

  return score;
}

function getCurrentReviewItem() {
  if (!reviewQueue.length) return null;
  const current = reviewQueue.find(item => item.id === currentReviewId);
  if (current) return current;
  currentReviewId = reviewQueue[0].id;
  return reviewQueue[0];
}

function getTodayReviewStats() {
  const total = allVocab.length;
  const due = reviewQueue.length;
  const hard = allVocab.filter(item => item.review.wrongCount > 0).length;
  const mastered = allVocab.filter(item => item.review.masteryLevel === 'familiar').length;
  const sessionTotal = sessionStats.completed + due;

  return {
    total,
    due,
    hard,
    mastered,
    sessionTotal
  };
}

function renderApp() {
  errorBoxEl.style.display = 'none';
  emptyStateEl.style.display = 'none';
  reviewLayoutEl.style.display = 'none';
  libraryPanelEl.style.display = 'none';
  noResultsEl.style.display = 'none';
  noReviewStateEl.style.display = 'none';

  if (allVocab.length === 0) {
    updateWordCount(0);
    emptyStateEl.style.display = 'block';
    return;
  }

  reviewLayoutEl.style.display = 'grid';
  libraryPanelEl.style.display = 'block';

  renderDashboard();
  renderWordLibrary();
}

function renderDashboard() {
  const stats = getTodayReviewStats();
  const currentItem = getCurrentReviewItem();
  const masteryRate = stats.total === 0 ? 0 : Math.round((stats.mastered / stats.total) * 100);
  const progress = stats.sessionTotal === 0 ? 0 : Math.round((sessionStats.completed / stats.sessionTotal) * 100);

  dueCountEl.textContent = String(stats.due);
  completedCountEl.textContent = String(sessionStats.completed);
  hardCountEl.textContent = String(stats.hard);
  masteryRateEl.textContent = `${masteryRate}%`;
  progressTextEl.textContent = `${sessionStats.completed} / ${stats.sessionTotal}`;
  progressBarEl.style.width = `${progress}%`;
  sessionCorrectEl.textContent = `Correct: ${sessionStats.correct}`;
  sessionWrongEl.textContent = `Wrong: ${sessionStats.wrong}`;
  queueStatusEl.textContent = stats.due > 0 ? `${stats.due} cards remaining` : 'Queue cleared';
  updateWordCount(getFilteredLibraryItems().length, allVocab.length);

  if (currentItem) {
    reviewHintEl.textContent = revealedDefinition
      ? 'After reviewing the definition, mark whether you know this word.'
      : 'Try to recall the meaning first, then reveal the answer.';
    renderCurrentReviewCard(currentItem);
  } else {
    reviewHintEl.textContent = 'No cards due. Browse the library below or come back later.';
    renderReviewCompleteState();
    noReviewStateEl.style.display = 'block';
  }
}

function renderCurrentReviewCard(item) {
  reviewCardEl.replaceChildren();
  const parsed = parseTranslation(item.translation || '');

  const top = document.createElement('div');
  top.className = 'review-top';

  const wordInfo = document.createElement('div');
  const word = document.createElement('div');
  word.className = 'review-word';
  word.textContent = item.word || '';
  wordInfo.appendChild(word);

  if (parsed.phonetic) {
    const phonetic = document.createElement('div');
    phonetic.className = 'review-phonetic';
    phonetic.textContent = parsed.phonetic;
    wordInfo.appendChild(phonetic);
  }

  const badges = document.createElement('div');
  badges.className = 'review-badges';
  badges.appendChild(createPill(parsed.pos || 'No POS', 'pill-neutral'));
  badges.appendChild(createPill(getMasteryLabel(item.review.masteryLevel), getMasteryPillClass(item.review.masteryLevel)));
  if (item.review.wrongCount > 0) {
    badges.appendChild(createPill(`Wrong ${item.review.wrongCount}x`, 'pill-danger'));
  }

  top.appendChild(wordInfo);
  top.appendChild(badges);

  const source = document.createElement('div');
  source.className = 'review-source';
  if (isSafeUrl(item.url)) {
    source.append('Source: ');
    const link = document.createElement('a');
    link.href = item.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = item.title || item.url;
    source.appendChild(link);
  } else {
    source.textContent = `Added: ${item.addedAt || 'Unknown'}`;
  }

  const definitionShell = document.createElement('div');
  definitionShell.className = 'definition-shell';

  const definitionHead = document.createElement('div');
  definitionHead.className = 'definition-head';
  const title = document.createElement('strong');
  title.textContent = 'Definition & Examples';
  const status = document.createElement('span');
  status.className = 'definition-status';
  status.textContent = revealedDefinition ? 'Answer revealed' : 'Answer hidden — recall first';
  definitionHead.appendChild(title);
  definitionHead.appendChild(status);

  const body = document.createElement('div');
  body.className = 'definition-body';

  const content = document.createElement('div');
  content.className = `definition-content${revealedDefinition ? '' : ' blurred'}`;
  renderTranslationText(content, item.translation || '');
  body.appendChild(content);

  const mask = document.createElement('div');
  mask.className = `definition-mask${revealedDefinition ? ' hidden' : ''}`;
  mask.dataset.action = 'reveal';
  const maskCopy = document.createElement('div');
  maskCopy.className = 'mask-copy';
  const maskTitle = document.createElement('strong');
  maskTitle.textContent = 'Recall first, then reveal';
  const maskText = document.createElement('span');
  maskText.textContent = 'Once you have an idea, click the button below to see the answer.';
  maskCopy.appendChild(maskTitle);
  maskCopy.appendChild(maskText);
  mask.appendChild(maskCopy);
  body.appendChild(mask);

  definitionShell.appendChild(definitionHead);
  definitionShell.appendChild(body);

  const actions = document.createElement('div');
  actions.className = 'review-actions';

  const revealBtn = document.createElement('button');
  revealBtn.className = 'btn btn-reveal';
  revealBtn.type = 'button';
  revealBtn.dataset.action = 'reveal';
  revealBtn.textContent = revealedDefinition ? 'Definition shown' : 'Show definition';
  revealBtn.disabled = revealedDefinition;

  const correctBtn = document.createElement('button');
  correctBtn.className = 'btn btn-know';
  correctBtn.type = 'button';
  correctBtn.dataset.action = 'correct';
  correctBtn.textContent = 'Know it';
  correctBtn.disabled = !revealedDefinition;

  const wrongBtn = document.createElement('button');
  wrongBtn.className = 'btn btn-unknown';
  wrongBtn.type = 'button';
  wrongBtn.dataset.action = 'wrong';
  wrongBtn.textContent = "Don't know";
  wrongBtn.disabled = !revealedDefinition;

  actions.appendChild(revealBtn);
  actions.appendChild(correctBtn);
  actions.appendChild(wrongBtn);

  const meta = document.createElement('div');
  meta.className = 'review-meta';
  meta.appendChild(createReviewMetaCard('Reviews', `${item.review.totalReviews} times`));
  meta.appendChild(createReviewMetaCard('Last result', item.review.lastResult === 'wrong' ? 'Wrong' : item.review.lastResult === 'correct' ? 'Correct' : 'Not yet reviewed'));
  meta.appendChild(createReviewMetaCard('Next review', formatReviewTime(item.review.nextReviewAt)));

  reviewCardEl.appendChild(top);
  reviewCardEl.appendChild(source);
  reviewCardEl.appendChild(definitionShell);
  reviewCardEl.appendChild(actions);
  reviewCardEl.appendChild(meta);
}

function renderReviewCompleteState() {
  reviewCardEl.replaceChildren();

  const card = document.createElement('div');
  card.className = 'mask-copy';
  const title = document.createElement('strong');
  title.textContent = 'Review round complete!';
  const text = document.createElement('span');
  text.textContent = 'Words you missed are scheduled for shorter intervals. Come back later to see them again.';
  card.appendChild(title);
  card.appendChild(text);

  const wrapper = document.createElement('div');
  wrapper.className = 'definition-shell';
  wrapper.style.minHeight = '260px';
  wrapper.style.display = 'flex';
  wrapper.style.alignItems = 'center';
  wrapper.style.justifyContent = 'center';
  wrapper.appendChild(card);

  reviewCardEl.appendChild(wrapper);
}

function createReviewMetaCard(label, value) {
  const card = document.createElement('div');
  card.className = 'review-meta-card';
  const title = document.createElement('span');
  title.textContent = label;
  const strong = document.createElement('strong');
  strong.textContent = value;
  card.appendChild(title);
  card.appendChild(strong);
  return card;
}

function renderWordLibrary() {
  const items = getFilteredLibraryItems();
  wordListEl.replaceChildren();
  noResultsEl.style.display = 'none';

  if (items.length === 0) {
    currentLibraryPage = 1;
    renderLibraryPagination(0, 0, 0, 0);
    noResultsEl.style.display = 'block';
    updateWordCount(0, allVocab.length);
    return;
  }

  const totalPages = Math.ceil(items.length / LIBRARY_PAGE_SIZE);
  currentLibraryPage = clampLibraryPage(currentLibraryPage, totalPages);
  const startIndex = (currentLibraryPage - 1) * LIBRARY_PAGE_SIZE;
  const pageItems = items.slice(startIndex, startIndex + LIBRARY_PAGE_SIZE);
  const fragment = document.createDocumentFragment();
  pageItems.forEach(item => {
    fragment.appendChild(createWordCard(item));
  });

  wordListEl.appendChild(fragment);
  renderLibraryPagination(startIndex + 1, startIndex + pageItems.length, items.length, totalPages);
  updateWordCount(items.length, allVocab.length);
}

function getFilteredLibraryItems() {
  const query = searchInput.value.trim().toLowerCase();
  clearSearchBtn.style.display = query ? 'inline-flex' : 'none';

  return allVocab
    .filter(item => matchFilter(item, activeFilter))
    .filter(item => {
      if (!query) return true;
      return item._wordLower.includes(query) || item._translationLower.includes(query) || item._titleLower.includes(query);
    })
    .sort((a, b) => {
      if (activeFilter === 'due') {
        return computeReviewPriority(b) - computeReviewPriority(a);
      }
      if (activeFilter === 'hard') {
        return b.review.wrongCount - a.review.wrongCount || computeReviewPriority(b) - computeReviewPriority(a);
      }
      if (activeFilter === 'mastered') {
        return b.review.streak - a.review.streak || b.review.correctCount - a.review.correctCount;
      }
      return b._addedAtTs - a._addedAtTs;
    });
}

function matchFilter(item, filter) {
  switch (filter) {
    case 'due':
      return isDueForReview(item);
    case 'hard':
      return item.review.wrongCount >= 2 || item.review.lastResult === 'wrong';
    case 'new':
      return item.review.totalReviews === 0;
    case 'mastered':
      return item.review.masteryLevel === 'familiar';
    default:
      return true;
  }
}

function createWordCard(item) {
  const parsed = parseTranslation(item.translation || '');
  const card = document.createElement('article');
  card.className = 'word-card';

  const header = document.createElement('div');
  header.className = 'word-card-header';

  const wordInfo = document.createElement('div');
  const word = document.createElement('div');
  word.className = 'word-card-word';
  word.textContent = item.word || '';
  wordInfo.appendChild(word);

  if (parsed.phonetic) {
    const phonetic = document.createElement('div');
    phonetic.className = 'word-card-phonetic';
    phonetic.textContent = parsed.phonetic;
    wordInfo.appendChild(phonetic);
  }

  const badges = document.createElement('div');
  badges.className = 'library-badges';
  if (parsed.pos) {
    const pos = document.createElement('span');
    pos.className = 'word-card-pos';
    pos.textContent = parsed.pos;
    badges.appendChild(pos);
  }
  badges.appendChild(createPill(getMasteryLabel(item.review.masteryLevel), getMasteryPillClass(item.review.masteryLevel)));

  header.appendChild(wordInfo);
  header.appendChild(badges);

  const meta = document.createElement('div');
  meta.className = 'library-meta';
  meta.appendChild(createMetaPill(`Wrong: ${item.review.wrongCount}`));
  meta.appendChild(createMetaPill(`Reviews: ${item.review.totalReviews}`));
  meta.appendChild(createMetaPill(`Streak: ${item.review.streak}`));
  meta.appendChild(createMetaPill(`Next: ${formatReviewTime(item.review.nextReviewAt)}`));

  const translation = document.createElement('div');
  translation.className = 'word-card-translation';
  renderTranslationText(translation, item.translation || '');

  const footer = document.createElement('div');
  footer.className = 'word-card-footer';
  footer.appendChild(createSourceLink(item));

  const actions = document.createElement('div');
  actions.className = 'word-card-actions';

  const time = document.createElement('span');
  time.textContent = item.addedAt || '';

  const deleteBtn = document.createElement('button');
  deleteBtn.className = 'word-card-delete';
  deleteBtn.type = 'button';
  deleteBtn.title = 'Delete';
  deleteBtn.dataset.index = String(item._index);
  deleteBtn.textContent = '×';

  actions.appendChild(time);
  actions.appendChild(deleteBtn);
  footer.appendChild(actions);

  card.appendChild(header);
  card.appendChild(meta);
  card.appendChild(translation);
  card.appendChild(footer);

  return card;
}

function renderLibraryPagination(start, end, totalItems, totalPages) {
  if (!libraryPaginationEl || !paginationInfoEl || !paginationControlsEl) return;

  if (totalItems === 0 || totalPages === 0) {
    libraryPaginationEl.style.display = 'none';
    paginationInfoEl.textContent = '';
    paginationControlsEl.replaceChildren();
    return;
  }

  libraryPaginationEl.style.display = 'flex';
  paginationInfoEl.textContent = `Page ${currentLibraryPage} / ${totalPages}, showing ${start}-${end} of ${totalItems}`;
  paginationControlsEl.replaceChildren();

  const controls = [
    createPaginationButton('Prev', currentLibraryPage - 1, currentLibraryPage === 1, 'nav'),
    ...buildPageNumberButtons(totalPages),
    createPaginationButton('Next', currentLibraryPage + 1, currentLibraryPage === totalPages, 'nav')
  ];

  controls.forEach(button => paginationControlsEl.appendChild(button));
}

function buildPageNumberButtons(totalPages) {
  const pages = new Set([1, totalPages, currentLibraryPage - 1, currentLibraryPage, currentLibraryPage + 1]);
  const sortedPages = Array.from(pages)
    .filter(page => page >= 1 && page <= totalPages)
    .sort((a, b) => a - b);
  const buttons = [];

  sortedPages.forEach((page, index) => {
    const previous = sortedPages[index - 1];
    if (index > 0 && page - previous > 1) {
      const ellipsis = document.createElement('span');
      ellipsis.className = 'pagination-ellipsis';
      ellipsis.textContent = '...';
      buttons.push(ellipsis);
    }

    buttons.push(createPaginationButton(String(page), page, false, page === currentLibraryPage ? 'page active' : 'page'));
  });

  return buttons;
}

function createPaginationButton(label, page, disabled, variant) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.className = `pagination-btn ${variant}`;
  button.dataset.page = String(page);
  button.disabled = disabled;
  return button;
}

function clampLibraryPage(page, totalPages) {
  if (totalPages <= 0) return 1;
  return Math.min(Math.max(page, 1), totalPages);
}

function createPill(text, className) {
  const pill = document.createElement('span');
  pill.className = `pill ${className}`;
  pill.textContent = text;
  return pill;
}

function createMetaPill(text) {
  const pill = document.createElement('span');
  pill.className = 'meta-pill';
  pill.textContent = text;
  return pill;
}

function getMasteryLabel(level) {
  switch (level) {
    case 'familiar':
      return 'Mastered';
    case 'weak':
      return 'Weak';
    case 'learning':
      return 'Learning';
    default:
      return 'New';
  }
}

function getMasteryPillClass(level) {
  switch (level) {
    case 'familiar':
      return 'pill-success';
    case 'weak':
      return 'pill-danger';
    case 'learning':
      return 'pill-warm';
    default:
      return 'pill-neutral';
  }
}

function parseTranslation(text) {
  const phoneticMatch = text.match(/音标:\s*(.+)/);
  const posMatch = text.match(/词性:\s*(.+)/);

  return {
    phonetic: phoneticMatch ? phoneticMatch[1].trim() : '',
    pos: posMatch ? posMatch[1].trim() : ''
  };
}

function renderTranslationText(container, text) {
  container.replaceChildren();

  if (!text.includes('释义:') && !text.includes('单词:')) {
    container.textContent = text;
    return;
  }

  const defsMatch = text.match(/释义:\s*\n?([\s\S]*?)(?=例句:|$)/);
  const exMatch = text.match(/例句:\s*\n?([\s\S]*?)$/);
  let hasStructuredContent = false;

  if (defsMatch) {
    defsMatch[1]
      .split('\n')
      .map(line => line.trim())
      .filter(line => line.startsWith('-'))
      .forEach(line => {
        hasStructuredContent = true;
        const item = document.createElement('div');
        item.textContent = line.replace(/^-\s*/, '');
        container.appendChild(item);
      });
  }

  if (exMatch) {
    const examples = exMatch[1]
      .split('\n')
      .map(line => line.trim())
      .filter(line => line.startsWith('-'));

    if (examples.length > 0) {
      hasStructuredContent = true;
      const section = document.createElement('div');
      section.style.marginTop = '10px';
      section.style.paddingTop = '10px';
      section.style.borderTop = '1px solid rgba(42, 74, 65, 0.08)';

      examples.forEach(line => {
        const [source = '', translation = ''] = line.replace(/^-\s*/, '').split('|');

        const sourceLine = document.createElement('div');
        sourceLine.textContent = source.trim();
        section.appendChild(sourceLine);

        if (translation.trim()) {
          const translationLine = document.createElement('div');
          translationLine.style.fontSize = '13px';
          translationLine.style.color = '#6f7c78';
          translationLine.textContent = translation.trim();
          section.appendChild(translationLine);
        }
      });

      container.appendChild(section);
    }
  }

  if (!hasStructuredContent) {
    container.textContent = text;
  }
}

function getTranslatorInputType(text) {
  const normalized = String(text || '').replace(/\s+/g, ' ').trim();
  if (!normalized) return 'idle';
  if (isSentenceText(normalized)) return 'sentence';
  return normalized.split(' ').length <= 1 ? 'word' : 'phrase';
}

function isSentenceText(text) {
  const normalized = String(text || '').replace(/["'""''()[\]]/g, '').trim();
  if (!normalized) return false;
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (/[.!?。！？]$/.test(normalized)) return true;
  if (normalized.includes('\n')) return true;
  if (tokens.length >= 6) return true;
  return normalized.length >= 60 && tokens.length >= 4;
}

function updateTranslatorMode(text = translatorInputEl.value) {
  const type = getTranslatorInputType(text);
  const map = {
    idle: 'Waiting for input',
    word: 'Word mode',
    phrase: 'Phrase mode',
    sentence: 'Sentence mode'
  };
  translatorModeEl.textContent = map[type] || 'Waiting for input';
}

function setTranslatorStatus(message = '', type = 'neutral') {
  if (!message) {
    translatorStatusEl.style.display = 'none';
    translatorStatusEl.textContent = '';
    translatorStatusEl.className = 'translator-status';
    return;
  }

  translatorStatusEl.style.display = 'block';
  translatorStatusEl.className = `translator-status ${type}`;
  translatorStatusEl.textContent = message;
}

function renderTranslatorEmpty() {
  translatorResultTitleEl.textContent = 'Waiting';
  translatorResultBadgeEl.textContent = 'Ready';
  translatorResultBadgeEl.className = 'translator-result-badge';
  translatorResultBodyEl.replaceChildren();

  const empty = document.createElement('div');
  empty.className = 'translator-empty-state';
  const title = document.createElement('strong');
  title.textContent = 'Try translating a word or sentence';
  const text = document.createElement('span');
  text.textContent = 'Results will appear here. Words and phrases can be added to your vocabulary with one click.';
  empty.appendChild(title);
  empty.appendChild(text);
  translatorResultBodyEl.appendChild(empty);

  translatorSaveEl.disabled = true;
  translatorSaveEl.textContent = 'Add to vocabulary';
  setTranslatorStatus('');
}

function renderTranslatorLoading(type) {
  translatorResultTitleEl.textContent = type === 'sentence' ? 'Translating sentence' : 'Translating word';
  translatorResultBadgeEl.textContent = 'Processing';
  translatorResultBadgeEl.className = 'translator-result-badge pending';
  translatorResultBodyEl.replaceChildren();

  const loading = document.createElement('div');
  loading.className = 'translator-loading';
  const spinner = document.createElement('div');
  spinner.className = 'translator-spinner';
  const text = document.createElement('span');
  text.textContent = 'Calling translation API...';
  loading.appendChild(spinner);
  loading.appendChild(text);
  translatorResultBodyEl.appendChild(loading);

  translatorSaveEl.disabled = true;
  translatorSaveEl.textContent = type === 'sentence' ? 'Not saved' : 'Translating...';
  setTranslatorStatus('');
}

function renderTranslatorResult() {
  const { normalizedText, type, translation, saved } = translatorState;
  translatorResultBodyEl.replaceChildren();

  if (!translation) {
    renderTranslatorEmpty();
    return;
  }

  translatorResultTitleEl.textContent = type === 'sentence' ? 'Translation' : 'Word / Phrase Analysis';
  translatorResultBadgeEl.textContent = type === 'sentence' ? 'Translation only' : saved ? 'Saved' : 'Ready to save';
  translatorResultBadgeEl.className = `translator-result-badge${type === 'sentence' ? ' sentence' : saved ? ' success' : ''}`;

  if (type === 'sentence') {
    const sentenceResult = document.createElement('div');
    sentenceResult.className = 'translator-sentence-result';
    sentenceResult.textContent = translation.trim();
    translatorResultBodyEl.appendChild(sentenceResult);
    translatorSaveEl.disabled = true;
    translatorSaveEl.textContent = 'Not saved';
    setTranslatorStatus('Sentence mode: translation only, not saved to vocabulary.', 'info');
    return;
  }

  const source = document.createElement('div');
  source.className = 'translator-source-text';
  source.textContent = normalizedText;

  const parsedWrap = document.createElement('div');
  parsedWrap.className = 'translator-parsed-result';
  renderTranslationText(parsedWrap, translation);

  translatorResultBodyEl.appendChild(source);
  translatorResultBodyEl.appendChild(parsedWrap);
  translatorSaveEl.disabled = saved;
  translatorSaveEl.textContent = saved ? 'Added to vocabulary' : 'Add to vocabulary';
  setTranslatorStatus(saved ? 'Saved. Check the library below.' : 'Words and phrases can be added to vocabulary.', saved ? 'success' : 'info');
}

function renderTranslatorError(message) {
  translatorResultTitleEl.textContent = 'Translation failed';
  translatorResultBadgeEl.textContent = 'Error';
  translatorResultBadgeEl.className = 'translator-result-badge error';
  translatorResultBodyEl.replaceChildren();

  const error = document.createElement('div');
  error.className = 'translator-empty-state error';
  const title = document.createElement('strong');
  title.textContent = 'Translation could not be completed';
  const text = document.createElement('span');
  text.textContent = message || 'Please try again later';
  error.appendChild(title);
  error.appendChild(text);
  translatorResultBodyEl.appendChild(error);

  translatorSaveEl.disabled = true;
  translatorSaveEl.textContent = 'Add to vocabulary';
  setTranslatorStatus(message || 'Translation failed', 'error');
}

function resetTranslatorState() {
  translatorState = {
    text: '',
    normalizedText: '',
    type: 'idle',
    translation: '',
    loading: false,
    saved: false
  };
  updateTranslatorMode('');
  renderTranslatorEmpty();
}

function requestTranslatorBridge(text) {
  return new Promise((resolve, reject) => {
    const requestId = `translator_${Date.now()}_${Math.random().toString(16).slice(2, 8)}`;
    const timeout = window.setTimeout(() => {
      window.removeEventListener('message', handleMessage);
      reject(new Error('Could not connect to translation. Make sure the extension is enabled and refresh the page.'));
    }, 20000);

    function handleMessage(event) {
      const data = event.data;
      if (event.source !== window) return;
      if (!data || data.source !== 'vocabsnap-content-script' || data.requestId !== requestId) return;

      window.clearTimeout(timeout);
      window.removeEventListener('message', handleMessage);

      if (!data.success) {
        reject(new Error(data.error || 'Translation failed'));
        return;
      }

      resolve(data.data || {});
    }

    window.addEventListener('message', handleMessage);
    window.postMessage({
      source: 'vocabsnap-vocab-page',
      type: 'translate-request',
      requestId,
      text
    }, '*');
  });
}

async function handleTranslatorSubmit() {
  const rawText = translatorInputEl.value;
  const normalizedText = String(rawText || '').trim();
  if (!normalizedText || translatorState.loading) return;

  const type = getTranslatorInputType(normalizedText);
  translatorState = {
    text: rawText,
    normalizedText,
    type,
    translation: '',
    loading: true,
    saved: false
  };
  updateTranslatorMode(normalizedText);
  renderTranslatorLoading(type);

  try {
    const response = await requestTranslatorBridge(normalizedText);
    const translatedText = String(response.translation || '').trim();
    const responseType = response.selectionType || type;

    if (!translatedText) {
      throw new Error('Translation result is empty');
    }

    translatorState = {
      ...translatorState,
      type: responseType,
      translation: translatedText,
      loading: false,
      saved: false
    };
    renderTranslatorResult();
  } catch (err) {
    translatorState = {
      ...translatorState,
      loading: false
    };
    renderTranslatorError(err.message);
  }
}

async function handleTranslatorSave() {
  if (translatorState.loading || !translatorState.translation) return;
  if (translatorState.type === 'sentence' || translatorState.saved) return;

  try {
    translatorSaveEl.disabled = true;
    translatorSaveEl.textContent = 'Saving...';
    setTranslatorStatus('');

    const response = await requestLocalApi('/api/vocab', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        word: translatorState.normalizedText,
        translation: translatorState.translation,
        url: window.location.href,
        title: 'VocabSnap Translator'
      })
    });

    translatorState.saved = true;
    renderTranslatorResult();
    setTranslatorStatus(`Added to vocabulary (${response.count} words total)`, 'success');
    const vocabData = canUseExtensionMessaging()
      ? await sendMessage('get-vocab')
      : await requestLocalApi('/api/vocab');
    allVocab = normalizeVocab(vocabData.vocab || []);
    reviewQueue = buildReviewQueue(allVocab);
    if (!reviewQueue.some(item => item.id === currentReviewId)) {
      currentReviewId = reviewQueue[0]?.id || '';
    }
    renderApp();
  } catch (err) {
    translatorSaveEl.disabled = false;
    translatorSaveEl.textContent = 'Retry save';
    setTranslatorStatus(`Save failed: ${err.message}`, 'error');
  }
}

function createSourceLink(item) {
  if (!isSafeUrl(item.url)) {
    const text = document.createElement('span');
    text.textContent = item.title || 'No source';
    return text;
  }

  const link = document.createElement('a');
  link.className = 'word-card-source';
  link.href = item.url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = item.title || item.url;
  link.textContent = item.title || 'Source';
  return link;
}

function isSafeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

async function handleReviewAnswer(result) {
  const item = getCurrentReviewItem();
  if (!item || !revealedDefinition) return;

  try {
    const response = await requestLocalApi('/api/vocab/review', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        id: item.id,
        result
      })
    });

    const updated = normalizeVocab([response.item])[0];
    allVocab = normalizeVocab(allVocab.map(entry => (entry.id === updated.id ? { ...entry, ...updated } : entry)));

    sessionStats.completed += 1;
    if (result === 'correct') {
      sessionStats.correct += 1;
    } else {
      sessionStats.wrong += 1;
    }

    reviewQueue = buildReviewQueue(allVocab);
    currentReviewId = reviewQueue[0]?.id || '';
    revealedDefinition = false;
    renderApp();
  } catch (err) {
    alert('Failed to save review result: ' + err.message);
  }
}

function handleRevealDefinition() {
  const item = getCurrentReviewItem();
  if (!item) return;
  revealedDefinition = true;
  renderDashboard();
}

async function deleteWord(index) {
  if (!Number.isInteger(index) || index < 0) return;
  if (!confirm('Delete this word?')) return;

  try {
    if (canUseExtensionMessaging()) {
      await sendMessage('delete-vocab', { index });
    } else {
      await requestLocalApi(`/api/vocab/${index}`, { method: 'DELETE' });
    }

    allVocab.splice(index, 1);
    allVocab = normalizeVocab(allVocab);
    reviewQueue = buildReviewQueue(allVocab);

    if (!reviewQueue.some(item => item.id === currentReviewId)) {
      currentReviewId = reviewQueue[0]?.id || '';
      revealedDefinition = false;
    }

    renderApp();
  } catch (err) {
    alert('Delete failed: ' + err.message);
  }
}

function handleSearch() {
  currentLibraryPage = 1;
  renderWordLibrary();
}

function exportCSV() {
  if (allVocab.length === 0) {
    alert('Vocabulary is empty, nothing to export');
    return;
  }

  const header = 'Word,Translation,Added At,Wrong Count,Total Reviews,Next Review At,Source URL\n';
  const rows = allVocab.map(item => {
    const word = `"${String(item.word || '').replace(/"/g, '""')}"`;
    const translation = `"${String(item.translation || '').replace(/"/g, '""').replace(/\n/g, ' ')}"`;
    const addedAt = `"${String(item.addedAt || '')}"`;
    const wrongCount = `"${String(item.review?.wrongCount || 0)}"`;
    const totalReviews = `"${String(item.review?.totalReviews || 0)}"`;
    const nextReviewAt = `"${String(item.review?.nextReviewAt || '')}"`;
    const url = `"${String(item.url || '').replace(/"/g, '""')}"`;
    return `${word},${translation},${addedAt},${wrongCount},${totalReviews},${nextReviewAt},${url}`;
  }).join('\n');

  const csv = '﻿' + header + rows;
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `vocabsnap-${new Date().toISOString().split('T')[0]}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function showLoading() {
  loadingEl.style.display = 'block';
  errorBoxEl.style.display = 'none';
  emptyStateEl.style.display = 'none';
  reviewLayoutEl.style.display = 'none';
  libraryPanelEl.style.display = 'none';
  noResultsEl.style.display = 'none';
}

function hideLoading() {
  loadingEl.style.display = 'none';
}

function showError(message) {
  errorTextEl.textContent = message;
  errorBoxEl.style.display = 'block';
  reviewLayoutEl.style.display = 'none';
  libraryPanelEl.style.display = 'none';
}

function updateWordCount(count, total) {
  if (total !== undefined && total !== count) {
    wordCountEl.textContent = `${count} / ${total} words`;
  } else {
    wordCountEl.textContent = `${count} words`;
  }
}

function bindEvents() {
  let searchTimer;
  translatorInputEl.addEventListener('input', () => {
    updateTranslatorMode(translatorInputEl.value);
    if (!translatorInputEl.value.trim() && !translatorState.loading) {
      resetTranslatorState();
    }
  });

  translatorInputEl.addEventListener('keydown', event => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      handleTranslatorSubmit();
    }
  });

  translatorSubmitEl.addEventListener('click', handleTranslatorSubmit);
  translatorClearEl.addEventListener('click', () => {
    translatorInputEl.value = '';
    resetTranslatorState();
    translatorInputEl.focus();
  });
  translatorSaveEl.addEventListener('click', handleTranslatorSave);

  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(handleSearch, 180);
  });

  clearSearchBtn.addEventListener('click', () => {
    searchInput.value = '';
    handleSearch();
    searchInput.focus();
  });

  exportBtn.addEventListener('click', exportCSV);

  settingsBtn.addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.runtime) {
      chrome.runtime.openOptionsPage();
    } else {
      alert('Open settings from the Chrome extension popup');
    }
  });

  retryBtn.addEventListener('click', loadVocab);

  wordListEl.addEventListener('click', event => {
    const deleteButton = event.target.closest('.word-card-delete');
    if (!deleteButton) return;
    const index = Number.parseInt(deleteButton.dataset.index, 10);
    deleteWord(index);
  });

  reviewCardEl.addEventListener('click', event => {
    const actionButton = event.target.closest('[data-action]');
    if (!actionButton) return;
    const action = actionButton.dataset.action;
    if (action === 'reveal') {
      handleRevealDefinition();
      return;
    }
    if (action === 'correct' || action === 'wrong') {
      handleReviewAnswer(action);
    }
  });

  filterChipsEl.addEventListener('click', event => {
    const chip = event.target.closest('.chip');
    if (!chip) return;

    activeFilter = chip.dataset.filter || 'all';
    currentLibraryPage = 1;
    filterChipsEl.querySelectorAll('.chip').forEach(node => {
      node.classList.toggle('active', node === chip);
    });
    renderWordLibrary();
  });

  paginationControlsEl.addEventListener('click', event => {
    const button = event.target.closest('.pagination-btn');
    if (!button || button.disabled) return;

    const nextPage = Number.parseInt(button.dataset.page, 10);
    if (!Number.isInteger(nextPage)) return;

    currentLibraryPage = nextPage;
    renderWordLibrary();
  });
}

function formatReviewTime(value) {
  const date = parseDateTime(value);
  if (!date) return 'Not scheduled';

  const diff = date.getTime() - Date.now();
  if (diff <= 0) return 'Due now';

  const minutes = Math.round(diff / (1000 * 60));
  if (minutes < 60) return `in ${minutes}m`;

  const hours = Math.round(diff / (1000 * 60 * 60));
  if (hours < 24) return `in ${hours}h`;

  const days = Math.round(diff / (1000 * 60 * 60 * 24));
  return `in ${days}d`;
}

function parseDateTime(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  const normalized = value.includes('T') ? value : value.replace(' ', 'T');
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date;
}

function canUseExtensionMessaging() {
  return Boolean(
    typeof chrome !== 'undefined' &&
    chrome.runtime &&
    typeof chrome.runtime.sendMessage === 'function' &&
    chrome.runtime.id
  );
}

function sendMessage(type, payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, payload }, response => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      if (!response?.success) {
        reject(new Error(response?.error || 'Request failed'));
        return;
      }

      resolve(response.data);
    });
  });
}

async function requestLocalApi(path, options = {}) {
  if (!serverToken) {
    throw new Error('Server token not found. Open the vocabulary page from the extension icon or re-save settings.');
  }

  const response = await fetch(`${serverUrl}${path}`, {
    ...options,
    headers: {
      ...(options.headers || {}),
      [TOKEN_HEADER]: serverToken
    }
  });

  const data = await response.json().catch(() => ({}));

  if (response.status === 401 || response.status === 403) {
    throw new Error('Unauthorized. Check your server token configuration.');
  }

  if (!response.ok) {
    throw new Error(data.error || 'Server error');
  }

  return data;
}

function getInitialServerUrl() {
  const localOrigin = normalizeLocalServerUrl(window.location.origin);
  return localOrigin || DEFAULT_SERVER_URL;
}

function normalizeLocalServerUrl(value) {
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

function hydrateServerToken() {
  try {
    const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
    const params = new URLSearchParams(hash);
    const hashToken = params.get('token');
    if (hashToken) {
      serverToken = hashToken;
      sessionStorage.setItem(TOKEN_STORAGE_KEY, hashToken);
      history.replaceState(null, '', window.location.pathname + window.location.search);
      return;
    }
  } catch {
    // Ignore hash parse errors
  }

  serverToken = sessionStorage.getItem(TOKEN_STORAGE_KEY) || '';
}
