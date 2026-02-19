/* EuroScout — Frontend Logic */

const INITIAL_GREETING =
    "Hi! I'm here to help you find the perfect European city for your solo trip. " +
    "Tell me — what kind of trip are you imagining? Are you drawn to buzzing city " +
    "energy or a slower, more intimate pace?";

const state = {
    conversation: [],   // [{role, content}] — first entry is always from the user
    ready: false,
    loading: false,
};

/* ── Init ────────────────────────────────────────────────────── */

document.addEventListener('DOMContentLoaded', () => {
    lucide.createIcons();

    // Inject greeting — display only, NOT added to state.conversation
    // (Anthropic API requires the first message to be from the user)
    appendAssistantMessage(INITIAL_GREETING);

    document.getElementById('chat-input').focus();

    document.getElementById('send-btn').addEventListener('click', handleSend);

    document.getElementById('chat-input').addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    });

    document.getElementById('start-over-btn').addEventListener('click', handleStartOver);
});

/* ── Send Handler ────────────────────────────────────────────── */

async function handleSend() {
    if (state.loading) return;

    const input = document.getElementById('chat-input');
    const message = input.value.trim();
    if (!message) return;

    clearError();
    input.value = '';
    appendUserMessage(message);
    setLoading(true);
    showTypingIndicator();

    try {
        const res = await fetch('/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message, conversation: state.conversation }),
        });
        const data = await res.json();

        removeTypingIndicator();

        if (!res.ok || data.error) {
            showError(data.error || 'Something went wrong. Please try again.');
            setLoading(false);
            return;
        }

        state.conversation = data.conversation;
        state.ready = data.ready;
        appendAssistantMessage(data.reply);

        if (state.ready) {
            // Brief pause so user reads the last message before transitioning
            setTimeout(fetchRecommendations, 800);
        } else {
            setLoading(false);
        }
    } catch (err) {
        removeTypingIndicator();
        showError('Network error. Check your connection and try again.');
        setLoading(false);
    }
}

/* ── Fetch Recommendations ───────────────────────────────────── */

async function fetchRecommendations() {
    const chatInput = document.getElementById('chat-input');
    const sendBtn = document.getElementById('send-btn');

    chatInput.disabled = true;
    sendBtn.disabled = true;
    document.getElementById('loading-section').hidden = false;

    try {
        const res = await fetch('/recommend', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ conversation: state.conversation }),
        });
        const data = await res.json();

        document.getElementById('loading-section').hidden = true;

        if (!res.ok || data.error) {
            showError(data.error || 'Could not generate recommendations. Please try again.');
            chatInput.disabled = false;
            sendBtn.disabled = false;
            setLoading(false);
            return;
        }

        renderResults(data);
    } catch (err) {
        document.getElementById('loading-section').hidden = true;
        showError('Network error generating recommendations. Try again.');
        chatInput.disabled = false;
        sendBtn.disabled = false;
        setLoading(false);
    }
}

/* ── Render Results ──────────────────────────────────────────── */

function renderResults(data) {
    const resultsSection = document.getElementById('results-section');
    const grid = document.getElementById('city-grid');
    const reasoning = document.getElementById('recommendation-reasoning');

    reasoning.textContent = data.recommendation_reasoning || '';
    grid.textContent = '';

    (data.cities || []).forEach((city) => {
        const card = buildCityCard(city);
        grid.appendChild(card);
    });

    resultsSection.hidden = false;
    // Trigger entrance animation on the next frame
    requestAnimationFrame(() => {
        requestAnimationFrame(() => {
            resultsSection.classList.add('results-visible');
        });
    });

    // Animate score bars after the section is visible
    setTimeout(() => {
        document.querySelectorAll('.score-bar').forEach((bar, i) => {
            const score = parseFloat(bar.dataset.score) || 0;
            const pct = (score / 10 * 100).toFixed(1);
            setTimeout(() => {
                bar.style.width = pct + '%';
                bar.style.setProperty('--score-pct', pct);
            }, i * 80);
        });
    }, 320);

    lucide.createIcons();

    resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ── Build City Card ─────────────────────────────────────────── */

function buildCityCard(city) {
    const card = document.createElement('article');
    card.className = 'city-card' + (city.top_pick ? ' top-pick' : '');
    card.setAttribute('role', 'listitem');

    if (city.top_pick) {
        const badge = document.createElement('div');
        badge.className = 'top-pick-badge';
        const icon = document.createElement('i');
        icon.setAttribute('data-lucide', 'star');
        icon.setAttribute('aria-hidden', 'true');
        badge.appendChild(icon);
        badge.appendChild(document.createTextNode(' Top pick'));
        card.appendChild(badge);
    }

    // Card header: city info + overall score
    const header = document.createElement('div');
    header.className = 'city-card-header';

    const infoBlock = document.createElement('div');

    const nameEl = document.createElement('h3');
    nameEl.className = 'city-name';
    nameEl.textContent = city.name || '';

    const countryEl = document.createElement('p');
    countryEl.className = 'city-country';
    countryEl.textContent = city.country || '';

    const taglineEl = document.createElement('p');
    taglineEl.className = 'city-tagline';
    taglineEl.textContent = city.tagline || '';

    infoBlock.appendChild(nameEl);
    infoBlock.appendChild(countryEl);
    infoBlock.appendChild(taglineEl);

    const scoreDisplay = document.createElement('div');
    scoreDisplay.className = 'overall-score-display';

    const scoreVal = document.createElement('span');
    scoreVal.className = 'overall-score-value';
    scoreVal.textContent = city.overall_score != null ? String(city.overall_score) : '';

    const scoreDenom = document.createElement('span');
    scoreDenom.className = 'overall-score-denom';
    scoreDenom.textContent = '/ 10';

    scoreDisplay.appendChild(scoreVal);
    scoreDisplay.appendChild(scoreDenom);

    header.appendChild(infoBlock);
    header.appendChild(scoreDisplay);
    card.appendChild(header);

    // Score rows
    const scoresBlock = document.createElement('div');
    scoresBlock.className = 'city-scores';

    scoresBlock.appendChild(buildScoreRow(
        'shield-check', 'Safety',
        city.safety_score, city.safety_reason,
        'var(--teal)'
    ));
    scoresBlock.appendChild(buildScoreRow(
        'map', 'Getting around',
        city.navigation_score, city.navigation_reason,
        'var(--orange)'
    ));
    scoresBlock.appendChild(buildScoreRow(
        'sparkles', 'Things to do',
        city.activities_score, city.activities_reason,
        'var(--colour-success)'
    ));

    card.appendChild(scoresBlock);

    // Summary
    const summary = document.createElement('p');
    summary.className = 'city-summary';
    summary.textContent = city.summary || '';
    card.appendChild(summary);

    // Advisory link
    const link = document.createElement('a');
    link.className = 'advisory-link';
    link.href = city.advisory_url || '#';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';

    const linkIcon = document.createElement('i');
    linkIcon.setAttribute('data-lucide', 'external-link');
    linkIcon.setAttribute('aria-hidden', 'true');
    link.appendChild(linkIcon);
    link.appendChild(document.createTextNode(' Official travel advisory'));

    card.appendChild(link);

    return card;
}

function buildScoreRow(icon, label, score, reason, colour) {
    const row = document.createElement('div');
    row.className = 'score-row';

    // Top line: label + value
    const top = document.createElement('div');
    top.className = 'score-row-top';

    const labelEl = document.createElement('span');
    labelEl.className = 'score-label';

    const iconEl = document.createElement('i');
    iconEl.setAttribute('data-lucide', icon);
    iconEl.setAttribute('aria-hidden', 'true');
    labelEl.appendChild(iconEl);
    labelEl.appendChild(document.createTextNode(label));

    const valueEl = document.createElement('span');
    valueEl.className = 'score-value';
    valueEl.textContent = `${score}/10`;

    top.appendChild(labelEl);
    top.appendChild(valueEl);

    // Bar
    const barContainer = document.createElement('div');
    barContainer.className = 'score-bar-container';

    const bar = document.createElement('div');
    bar.className = 'score-bar';
    bar.dataset.score = score;
    bar.style.background = colour;
    barContainer.appendChild(bar);

    // Reason
    const reasonEl = document.createElement('p');
    reasonEl.className = 'score-reason';
    reasonEl.textContent = reason || '';

    row.appendChild(top);
    row.appendChild(barContainer);
    row.appendChild(reasonEl);

    return row;
}

/* ── Start Over ──────────────────────────────────────────────── */

function handleStartOver() {
    if (!window.confirm('Start a new conversation? This will clear your current session.')) return;

    state.conversation = [];
    state.ready = false;
    state.loading = false;

    document.getElementById('city-grid').textContent = '';
    document.getElementById('recommendation-reasoning').textContent = '';

    const resultsSection = document.getElementById('results-section');
    resultsSection.classList.remove('results-visible');
    resultsSection.hidden = true;

    document.getElementById('chat-messages').textContent = '';
    clearError();

    const input = document.getElementById('chat-input');
    input.disabled = false;
    input.value = '';

    document.getElementById('send-btn').disabled = false;

    appendAssistantMessage(INITIAL_GREETING);
    lucide.createIcons();
    input.focus();
}

/* ── Message Helpers ─────────────────────────────────────────── */

function appendUserMessage(text) {
    appendMessage('user', text);
}

function appendAssistantMessage(text) {
    appendMessage('assistant', text);
}

function appendMessage(role, text) {
    const messages = document.getElementById('chat-messages');

    const wrapper = document.createElement('div');
    wrapper.className = `message ${role}`;

    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';
    bubble.textContent = text;

    wrapper.appendChild(bubble);
    messages.appendChild(wrapper);
    messages.scrollTop = messages.scrollHeight;
}

function showTypingIndicator() {
    const messages = document.getElementById('chat-messages');

    const wrapper = document.createElement('div');
    wrapper.className = 'message assistant';
    wrapper.id = 'typing-indicator';

    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';

    const indicator = document.createElement('div');
    indicator.className = 'typing-indicator';

    for (let i = 0; i < 3; i++) {
        const dot = document.createElement('span');
        dot.className = 'typing-dot';
        indicator.appendChild(dot);
    }

    bubble.appendChild(indicator);
    wrapper.appendChild(bubble);
    messages.appendChild(wrapper);
    messages.scrollTop = messages.scrollHeight;
}

function removeTypingIndicator() {
    document.getElementById('typing-indicator')?.remove();
}

/* ── State & Error Helpers ───────────────────────────────────── */

function setLoading(val) {
    state.loading = val;
    document.getElementById('send-btn').disabled = val;
    if (!val) document.getElementById('chat-input').disabled = false;
}

function showError(msg) {
    const el = document.getElementById('chat-error');
    el.textContent = msg;
    el.hidden = false;
}

function clearError() {
    const el = document.getElementById('chat-error');
    el.textContent = '';
    el.hidden = true;
}
