(function () {
  'use strict';

  const API_URL = '/api/schedule';
  const CACHE_KEY = 'se_schedule_cache_v7';
  const CACHE_TTL = 10 * 60 * 1000;
  const WATCH_PAGE = 'watch.html';
  const SITE_ORIGIN = 'https://thestreameastt.xyz';

  const SPORTS = [
    { key: 'all',    label: 'All Sports',  icon: '🏆' },
    { key: 'nfl',    label: 'NFL',         icon: '🏈' },
    { key: 'cfb',    label: 'NCAAF',       icon: '🏟️' },
    { key: 'nba',    label: 'NBA',         icon: '🏀' },
    { key: 'nhl',    label: 'NHL',         icon: '🏒' },
    { key: 'mlb',    label: 'MLB',         icon: '⚾' },
    { key: 'soccer', label: 'Soccer',      icon: '⚽' },
    { key: 'fight',  label: 'Fight',       icon: '🥊' },
    { key: 'motor',  label: 'F1 & Racing', icon: '🏎️' }
  ];

  const state = {
    events: [],
    days: [],
    selectedDay: null,
    sport: 'all',
    query: '',
    liveOnly: false,
    loaded: false,
    fetching: false
  };

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function cleanUrl(url) {
    const s = String(url || '').trim();
    if (!s) return '';
    if (s.indexOf('//') === 0) return 'https:' + s;
    if (s.indexOf('http://') === 0) return 'https://' + s.slice(7);
    return s;
  }

  function initials(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return parts.slice(0, 2).map(function (p) { return p.charAt(0); }).join('').toUpperCase();
  }

  function normaliseApi(payload) {
    let groups = [];

    if (Array.isArray(payload && payload.groups)) {
      groups = payload.groups;
    } else if (Array.isArray(payload && payload.events)) {
      groups = [{ events: payload.events }];
    } else if (Array.isArray(payload)) {
      groups = [{ events: payload }];
    }

    const out = [];
    const seen = {};

    groups.forEach(function (group, gi) {
      const events = Array.isArray(group && group.events) ? group.events : [];

      events.forEach(function (e, ei) {
        const id = String((e && (e.id || e.eventId)) || ('event-' + gi + '-' + ei));
        if (seen[id]) return;
        seen[id] = true;

        const away = (e && (e.away || e.awayTeam || e.teamOne)) || '';
        const home = (e && (e.home || e.homeTeam || e.teamTwo)) || '';
        const title = (e && (e.title || e.name)) || [away, home].filter(Boolean).join(' at ') || 'Live Event';
        const startsAt = (e && (e.startsAt || e.startTime || e.dateTime || e.date)) || '';
        const startMs = startsAt ? Date.parse(startsAt) : 0;

        const sources = Array.isArray(e && e.sources)
          ? e.sources.map(function (s) {
              return {
                name: (s && s.name) || 'Stream',
                url: cleanUrl(s && s.url),
                isPrimary: !!(s && s.isPrimary)
              };
            })
          : [];

        out.push({
          raw: e || {},
          id: id,
          away: away,
          home: home,
          title: title,
          startsAt: startsAt,
          startMs: isNaN(startMs) ? 0 : startMs,
          startDate: (!isNaN(startMs) && startMs) ? new Date(startMs) : null,
          status: String((e && e.status) || ''),
          league: (e && e.league) || (group && (group.league || group.label)) || (e && e.category) || (group && group.category) || 'Sports',
          category: (e && e.category) || (group && group.category) || '',
          leagueIcon: cleanUrl((e && e.leagueIcon) || (group && group.leagueIcon) || ''),
          awayBadge: cleanUrl((e && (e.awayBadge || e.teamOneLogo)) || ''),
          homeBadge: cleanUrl((e && (e.homeBadge || e.teamTwoLogo)) || ''),
          embedBase: cleanUrl((e && e.embedBase) || ''),
          sources: sources,
          viewers: Number((e && e.viewers) || 0),
          order: gi * 10000 + ei
        });
      });
    });

    return out;
  }

  function sportOf(e) {
    const s = ((e.category || '') + ' ' + (e.league || '') + ' ' + (e.title || '')).toLowerCase();

    if (/\bnfl\b/.test(s)) return 'nfl';
    if (/(college football|ncaaf|\bcfb\b)/.test(s)) return 'cfb';
    if (/(\bnba\b|wnba|basketball|ncaab)/.test(s)) return 'nba';
    if (/(\bnhl\b|hockey)/.test(s)) return 'nhl';
    if (/(\bmlb\b|baseball|world series)/.test(s)) return 'mlb';
    if (/(ufc|mma|boxing|fight|combat)/.test(s)) return 'fight';
    if (/(formula|f1|motogp|nascar|indycar|racing|grand prix)/.test(s)) return 'motor';
    if (/(soccer|football|uefa|fifa|premier league|la liga|serie a|bundesliga|ligue 1|mls|champions league|europa|conference league|copa|eredivisie)/.test(s)) return 'soccer';

    return 'other';
  }

  function isLiveEvent(e) {
    const st = String(e.status || '').toLowerCase();

    if (/(postponed|cancel|susp)/.test(st)) return false;
    if (/(live|in[ -]?progress|halftime|half-time|1st|2nd|3rd|4th|q[1-4]|ot)/.test(st)) return true;
    if (/(final|ended|full[ -]?time|ft\b)/.test(st)) return false;
    if (!e.startMs) return false;

    const now = Date.now();
    return now >= e.startMs - 5 * 60000 && now <= e.startMs + 3 * 60 * 60000;
  }

  function statusOf(e) {
    const st = String(e.status || '').toLowerCase();

    if (/(postponed)/.test(st)) return { cls: '', text: 'Postponed', isLive: false };
    if (/(cancel)/.test(st)) return { cls: '', text: 'Cancelled', isLive: false };
    if (isLiveEvent(e)) return { cls: 'live', text: 'Live', isLive: true };
    if (/(final|ended|full[ -]?time)/.test(st)) return { cls: 'final', text: 'Final', isLive: false };
    if (!e.startMs) return { cls: '', text: 'Scheduled', isLive: false };

    const now = Date.now();
    const diff = e.startMs - now;

    if (diff <= 0 && now <= e.startMs + 3 * 60 * 60000) {
      return { cls: 'live', text: 'Live', isLive: true };
    }
    if (diff <= 0) return { cls: 'final', text: 'Ended', isLive: false };
    if (diff < 60 * 60000) return { cls: 'soon', text: 'In ' + Math.max(1, Math.round(diff / 60000)) + 'm', isLive: false };
    if (diff < 24 * 60 * 60000) return { cls: '', text: 'In ' + Math.round(diff / 3600000) + 'h', isLive: false };

    return { cls: '', text: 'Scheduled', isLive: false };
  }

  function pad(n) { return String(n).padStart(2, '0'); }

  function dayKeyOf(e) {
    if (!e.startDate) return '';
    return e.startDate.getFullYear() + '-' + pad(e.startDate.getMonth() + 1) + '-' + pad(e.startDate.getDate());
  }

  function dayKeyFromDate(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function dayLabel(key) {
    if (!key) return 'TBD';
    const today = dayKeyFromDate(new Date());
    const y = new Date();
    y.setDate(y.getDate() - 1);
    const t = new Date();
    t.setDate(t.getDate() + 1);

    if (key === today) return 'Today';
    if (key === dayKeyFromDate(y)) return 'Yesterday';
    if (key === dayKeyFromDate(t)) return 'Tomorrow';

    const d = new Date(key + 'T12:00:00');
    if (isNaN(d.getTime())) return key;
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  function formatTime(e) {
    if (!e.startDate) return 'TBD';
    return e.startDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function formatFullDate(e) {
    if (!e.startDate) return 'Time not listed';
    return e.startDate.toLocaleString([], {
      weekday: 'short', month: 'short', day: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  }

  function badgeHtml(name, badgeUrl) {
    if (badgeUrl) {
      return '<span class="team-badge"><img src="' + esc(badgeUrl) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'"></span>';
    }
    return '<span class="team-badge"><span class="badge-fallback">' + esc(initials(name)) + '</span></span>';
  }

  function gameRowHtml(e) {
    const st = statusOf(e);
    const href = WATCH_PAGE + '?id=' + encodeURIComponent(e.id);
    const away = e.away || 'Away Team';
    const home = e.home || 'Home Team';

    return (
      '<article class="game-row' + (st.isLive ? ' is-live' : '') + '">' +
        '<div class="game-time">' +
          '<strong>' + esc(formatTime(e)) + '</strong>' +
          '<span>' + esc(dayLabel(dayKeyOf(e))) + '</span>' +
        '</div>' +
        '<div class="game-teams">' +
          '<span class="team">' + badgeHtml(away, e.awayBadge) + '<span class="team-name">' + esc(away) + '</span></span>' +
          '<span class="at-sign">@</span>' +
          '<span class="team">' + badgeHtml(home, e.homeBadge) + '<span class="team-name">' + esc(home) + '</span></span>' +
        '</div>' +
        '<div class="game-side">' +
          '<span class="status-badge ' + st.cls + '">' + esc(st.text) + '</span>' +
          '<a class="watch-btn" href="' + esc(href) + '">Watch</a>' +
        '</div>' +
      '</article>'
    );
  }

  function eventMatchesSport(e, sport) {
    if (sport === 'all') return true;
    if (sport === 'live') return isLiveEvent(e);
    return sportOf(e) === sport;
  }

  function eventMatchesQuery(e, q) {
    if (!q) return true;
    const hay = [e.title, e.away, e.home, e.league, e.category].join(' ').toLowerCase();
    return hay.indexOf(q) !== -1;
  }

  function dayEvents() {
    return state.events.filter(function (e) {
      return dayKeyOf(e) === state.selectedDay;
    });
  }

  function selectedEvents() {
    const q = state.query.trim().toLowerCase();
    return dayEvents().filter(function (e) {
      if (!eventMatchesSport(e, state.sport)) return false;
      if (state.liveOnly && !isLiveEvent(e)) return false;
      if (!eventMatchesQuery(e, q)) return false;
      return true;
    });
  }

  function ensureSelectedDay() {
    const days = [];
    state.events.forEach(function (e) {
      const d = dayKeyOf(e);
      if (d && days.indexOf(d) === -1) days.push(d);
    });
    days.sort();

    const today = dayKeyFromDate(new Date());
    if (!state.selectedDay || days.indexOf(state.selectedDay) === -1) {
      state.selectedDay = days.indexOf(today) !== -1 ? today : (days[0] || today);
    }

    state.days = days.indexOf(today) === -1 ? days.concat(today).sort() : days.slice();
  }

  function renderDays() {
    const select = $('#daySelect');
    if (!select) return;

    const days = (state.days && state.days.length) ? state.days : [dayKeyFromDate(new Date())];
    select.innerHTML = days.map(function (d) {
      return '<option value="' + esc(d) + '"' + (d === state.selectedDay ? ' selected' : '') + '>' + esc(dayLabel(d)) + '</option>';
    }).join('');
  }

  function renderTiles() {
    const box = $('#sportGrid');
    if (!box) return;

    const list = dayEvents();

    box.innerHTML = SPORTS.map(function (sport) {
      const count = list.filter(function (e) { return eventMatchesSport(e, sport.key); }).length;
      const live = list.filter(function (e) {
        return eventMatchesSport(e, sport.key) && isLiveEvent(e);
      }).length;

      return (
        '<button type="button" class="sport-tile' + (state.sport === sport.key ? ' is-active' : '') + '" data-sport="' + esc(sport.key) + '">' +
          '<span class="tile-icon">' + esc(sport.icon) + '</span>' +
          '<span class="tile-copy">' +
            '<b>' + esc(sport.label) + '</b>' +
            '<small>' + count + ' game' + (count === 1 ? '' : 's') + (live ? ' · ' + live + ' live' : '') + '</small>' +
          '</span>' +
        '</button>'
      );
    }).join('');
  }

  function renderBoard() {
    const box = $('#scheduleList');
    const countEl = $('#resultCount');
    if (!box) return;

    const list = selectedEvents();

    if (countEl) {
      countEl.textContent = list.length
        ? list.length + ' event' + (list.length === 1 ? '' : 's') + ' on ' + dayLabel(state.selectedDay)
        : 'No events match these filters';
    }

    if (!list.length) {
      box.innerHTML =
        '<div class="empty-state">' +
          '<strong>No matches found</strong>' +
          'Try another day, clear the search or choose a different sport.' +
        '</div>';
      return;
    }

    const groups = [];
    const map = {};

    list.forEach(function (e) {
      const key = e.league || 'Sports';
      if (!map[key]) {
        map[key] = {
          league: key,
          icon: e.leagueIcon || '',
          events: []
        };
        groups.push(map[key]);
      }
      map[key].events.push(e);
    });

    groups.sort(function (a, b) {
      const aLive = a.events.some(isLiveEvent) ? 1 : 0;
      const bLive = b.events.some(isLiveEvent) ? 1 : 0;
      if (aLive !== bLive) return bLive - aLive;
      const aMin = Math.min.apply(null, a.events.map(function (e) { return e.startMs || 0; }));
      const bMin = Math.min.apply(null, b.events.map(function (e) { return e.startMs || 0; }));
      return aMin - bMin;
    });

    box.innerHTML = groups.map(function (group) {
      const events = group.events.slice().sort(function (a, b) {
        const al = isLiveEvent(a) ? 0 : 1;
        const bl = isLiveEvent(b) ? 0 : 1;
        if (al !== bl) return al - bl;
        return (a.startMs || 0) - (b.startMs || 0);
      });

      const liveCount = events.filter(isLiveEvent).length;

      return (
        '<section class="league-block">' +
          '<header class="league-head">' +
            (group.icon ? '<img src="' + esc(group.icon) + '" alt="" loading="lazy" onerror="this.style.display=\'none\'">' : '') +
            '<h3>' + esc(group.league) + '</h3>' +
            '<span class="league-count">' + events.length + ' event' + (events.length === 1 ? '' : 's') + (liveCount ? ' · ' + liveCount + ' live' : '') + '</span>' +
          '</header>' +
          events.map(gameRowHtml).join('') +
        '</section>'
      );
    }).join('');
  }

  function updateHeader() {
    const pill = $('#livePill');
    const list = dayEvents();
    const live = list.filter(isLiveEvent).length;

    if (pill) {
      pill.textContent = live ? live + ' Live' : list.length + ' Matches';
    }

    const heroGames = $('#heroGames');
    const heroLive = $('#heroLive');
    const heroSports = $('#heroSports');

    if (heroGames) heroGames.textContent = String(list.length);
    if (heroLive) heroLive.textContent = String(live);

    if (heroSports) {
      const sports = {};
      list.forEach(function (e) { sports[sportOf(e)] = true; });
      heroSports.textContent = String(Object.keys(sports).length || 0);
    }
  }

  function renderAll() {
    if (!$('#scheduleList')) return;

    ensureSelectedDay();
    renderDays();
    renderTiles();
    renderBoard();
    updateHeader();

    $$('.nav-link[data-nav-sport]').forEach(function (link) {
      const key = link.getAttribute('data-nav-sport');
      link.classList.toggle('is-active', (key === state.sport && !state.liveOnly) || (key === 'live' && state.liveOnly));
    });
  }

  function readCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.data) return null;
      return parsed;
    } catch (err) {
      return null;
    }
  }

  function writeCache(payload) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), data: payload }));
    } catch (err) {}
  }

  async function fetchSchedule() {
    const res = await fetch(API_URL + '?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.json();
  }

  async function loadHome(force) {
    const box = $('#scheduleList');
    if (!box || state.fetching) return;

    if (!state.loaded) {
      const cached = readCache();
      if (cached && cached.data) {
        state.events = normaliseApi(cached.data);
        state.loaded = true;
        renderAll();
      }
    }

    state.fetching = true;
    try {
      const payload = await fetchSchedule();
      writeCache(payload);
      state.events = normaliseApi(payload);
      state.loaded = true;
      renderAll();
    } catch (err) {
      if (!state.loaded) {
        box.innerHTML =
          '<div class="empty-state">' +
            '<strong>Could not load the schedule</strong>' +
            'The schedule API is slow or not responding right now. Please press Refresh in a moment.' +
          '</div>';
      }
    } finally {
      state.fetching = false;
    }
  }

  function bindHomeEvents() {
    const search = $('#searchInput');
    const day = $('#daySelect');
    const live = $('#liveToggle');
    const refresh = $('#refreshBtn');
    const sports = $('#sportGrid');

    if (search) {
      search.addEventListener('input', function (e) {
        state.query = e.target.value || '';
        renderBoard();
      });
    }

    if (day) {
      day.addEventListener('change', function (e) {
        state.selectedDay = e.target.value;
        renderTiles();
        renderBoard();
        updateHeader();
      });
    }

    if (live) {
      live.addEventListener('change', function (e) {
        state.liveOnly = !!e.target.checked;
        renderTiles();
        renderBoard();
        updateHeader();
      });
    }

    if (sports) {
      sports.addEventListener('click', function (e) {
        const tile = e.target.closest('[data-sport]');
        if (!tile) return;
        state.sport = tile.getAttribute('data-sport');
        renderTiles();
        renderBoard();
        updateHeader();
      });
    }

    if (refresh) {
      refresh.addEventListener('click', async function () {
        refresh.classList.add('is-loading');
        await loadHome(true);
        refresh.classList.remove('is-loading');
      });
    }
  }

  function readInitialFilters() {
    const params = new URLSearchParams(window.location.search);
    const sport = params.get('sport') || params.get('filter') || 'all';
    let q = (params.get('q') || '').trim();
    const live = params.get('live');

    const lowQ = q.toLowerCase();
    if (lowQ) {
      if (lowQ.includes('nfl') || lowQ.includes('redditnfl')) {
        state.sport = 'nfl';
        q = '';
      } else if (lowQ.includes('nba')) {
        state.sport = 'nba';
        q = '';
      } else if (lowQ.includes('soccer')) {
        state.sport = 'soccer';
        q = '';
      } else if (lowQ.includes('ufc') || lowQ.includes('mma') || lowQ.includes('box')) {
        state.sport = 'fight';
        q = '';
      } else if (lowQ.includes('live')) {
        state.liveOnly = true;
        state.sport = 'all';
        q = '';
      } else if (
        lowQ.includes('streameast') ||
        lowQ.includes('methstreams') ||
        lowQ.includes('crackstreams') ||
        lowQ.includes('buffstreams') ||
        lowQ.includes('totlasportek')
      ) {
        state.sport = 'all';
        q = '';
      }
    }

    if (sport === 'live') {
      state.liveOnly = true;
      state.sport = 'all';
    } else if (!q && SPORTS.some(function (s) { return s.key === sport; })) {
      state.sport = sport;
    }

    if (live === '1') state.liveOnly = true;
    state.query = q;

    const search = $('#searchInput');
    const liveToggle = $('#liveToggle');
    if (search) search.value = q;
    if (liveToggle) liveToggle.checked = state.liveOnly;
  }

  async function initHomePage() {
    if (!$('#scheduleList')) return;
    readInitialFilters();
    bindHomeEvents();
    await loadHome(false);
    setInterval(function () { loadHome(false); }, 60000);
  }

  let currentSourceUrl = '';
  let watchEvent = null;

  function watchTeamBadge(name, badgeUrl, size) {
    if (badgeUrl) {
      return '<img src="' + esc(badgeUrl) + '" alt="" onerror="this.style.display=\'none\'">';
    }
    return '<span class="badge-fallback" style="font-size:' + (size === 'large' ? '13px' : '9px') + '">' + esc(initials(name)) + '</span>';
  }

  function watchTeamHtml(name, badge, side) {
    return (
      '<span class="watch-team">' +
        watchTeamBadge(name, badge, 'small') +
        '<span>' + esc(name || side + ' team') + '</span>' +
      '</span>'
    );
  }

  function renderWatchSources(e) {
    const list = $('#watchSources');
    const frame = $('#watchFrame');
    const placeholder = $('#watchPlaceholder');
    const external = $('#watchExternalBtn');

    if (!list || !frame || !placeholder) return;

    let sources = (e.sources || []).filter(function (s) { return s.url; });

    if (!sources.length && e.embedBase) {
      sources = [{ name: 'Primary stream', url: e.embedBase, isPrimary: true }];
    }

    if (!sources.length) {
      currentSourceUrl = '';
      frame.src = 'about:blank';
      placeholder.hidden = false;
      placeholder.innerHTML =
        '<b>No stream source listed</b>' +
        '<span>This event is on the schedule, but a player source has not been added yet.</span>';
      if (external) external.style.display = 'none';
      list.innerHTML = '<span class="source-note">No stream source available yet.</span>';
      return;
    }

    let primaryIndex = 0;
    sources.forEach(function (s, i) {
      if (s.isPrimary) primaryIndex = i;
    });

    function selectSource(index) {
      const source = sources[index];
      if (!source) return;

      currentSourceUrl = source.url;
      placeholder.hidden = true;
      frame.src = source.url;
      frame.title = e.title + ' stream';

      if (external) {
        external.href = source.url;
        external.style.display = 'inline-flex';
      }

      $$('.source-tab', list).forEach(function (btn, i) {
        btn.classList.toggle('is-active', i === index);
      });
    }

    list.innerHTML = sources.map(function (s, i) {
      return '<button type="button" class="source-tab' + (i === primaryIndex ? ' is-active' : '') + '" data-source-index="' + i + '">' +
        esc(s.name || ('Stream ' + (i + 1))) +
      '</button>';
    }).join('');

    list.addEventListener('click', function (event) {
      const btn = event.target.closest('[data-source-index]');
      if (!btn) return;
      selectSource(Number(btn.getAttribute('data-source-index')));
    });

    selectSource(primaryIndex);
  }

  function recordFor(e, side) {
    const raw = e.raw || {};
    const keys = side === 'home'
      ? ['homeRecord', 'homeTeamRecord', 'home_record']
      : ['awayRecord', 'awayTeamRecord', 'away_record'];

    for (let i = 0; i < keys.length; i++) {
      if (raw[keys[i]]) return raw[keys[i]];
    }
    return '';
  }

  function formFor(e, side) {
    const raw = e.raw || {};
    const value = raw[side === 'home' ? 'homeForm' : 'awayForm'];
    return Array.isArray(value) ? value : [];
  }

  function teamCard(e, side) {
    const name = side === 'home' ? (e.home || 'Home Team') : (e.away || 'Away Team');
    const badge = side === 'home' ? e.homeBadge : e.awayBadge;
    const record = recordFor(e, side);
    const form = formFor(e, side);

    const meta = [];
    if (record) meta.push('<span>' + esc(record) + '</span>');
    if (form.length) meta.push('<span>Form: ' + esc(form.join(' · ')) + '</span>');
    if (!meta.length) meta.push('<span>Record not included in this feed</span>');

    return (
      '<article class="team-card">' +
        '<div class="team-card-top">' +
          '<span class="team-card-badge">' + watchTeamBadge(name, badge, 'large') + '</span>' +
          '<div>' +
            '<span class="side-tag">' + (side === 'home' ? 'Home' : 'Away') + '</span>' +
            '<h3>' + esc(name) + '</h3>' +
          '</div>' +
        '</div>' +
        '<div class="team-meta">' + meta.join('') + '</div>' +
      '</article>'
    );
  }

  function venueObject(e) {
    const raw = e.raw || {};
    if (raw.venue && typeof raw.venue === 'object') return raw.venue;
    return {
      name: raw.venue || raw.stadium || '',
      roof: raw.roof || '',
      surface: raw.surface || '',
      city: raw.city || raw.location || ''
    };
  }

  function renderWatchInfo(e) {
    const info = $('#gameInfoGrid');
    const facts = $('#matchFacts');
    const teams = $('#teamCards');

    if (info) {
      const sources = (e.sources || []).filter(function (s) { return s.url; });
      const rows = [
        ['Kick-off', formatFullDate(e)],
        ['League', e.league || 'Sports'],
        ['Event ID', e.id],
        ['Status', statusOf(e).text],
        ['Stream sources', sources.length ? sources.length + ' available' : 'Not listed yet'],
        ['Venue', venueObject(e).name || 'Not listed']
      ];

      info.innerHTML = rows.map(function (row) {
        return '<div class="info-item"><span>' + esc(row[0]) + '</span><strong>' + esc(row[1]) + '</strong></div>';
      }).join('');
    }

    if (facts) {
      const v = venueObject(e);
      const sourceNames = (e.sources || []).map(function (s) { return s.name; }).filter(Boolean).join(', ');
      const items = [
        ['Stadium', v.name || 'Not listed'],
        ['Roof', v.roof || 'Not listed'],
        ['Surface', v.surface || 'Not listed'],
        ['Broadcast / sources', sourceNames || 'Not listed']
      ];

      facts.innerHTML = items.map(function (row) {
        return '<div class="fact"><span>' + esc(row[0]) + '</span><strong>' + esc(row[1]) + '</strong></div>';
      }).join('');
    }

    if (teams) {
      teams.innerHTML = teamCard(e, 'away') + teamCard(e, 'home');
    }
  }

  function renderLeaders(e) {
    const box = $('#leadersGrid');
    if (!box) return;

    const raw = e.raw || {};
    let leaders = raw.leaders || raw.statLeaders || (raw.stats && raw.stats.leaders);

    if (Array.isArray(leaders) && leaders.length) {
      box.innerHTML = leaders.slice(0, 6).map(function (item) {
        const label = item.label || item.category || item.stat || 'Leader';
        const name = item.name || item.player || item.athlete || '—';
        const value = item.value || item.displayValue || item.statLine || '';
        return '<div class="leader-card"><span>' + esc(label) + '</span><strong>' + esc(name) + '</strong><small>' + esc(value) + '</small></div>';
      }).join('');
      return;
    }

    box.innerHTML =
      '<div class="info-empty">' +
        '<strong>Player-level leaders are not available</strong>' +
        'This schedule feed provides fixtures, team names and stream sources. Passing, rushing, receiving or scoring leaders are not included for every event.' +
      '</div>';
  }

  function renderRelated(e, events) {
    const box = $('#watchRelated');
    if (!box) return;

    const currentDay = dayKeyOf(e);
    let list = events.filter(function (item) {
      return item.id !== e.id && dayKeyOf(item) === currentDay;
    });

    if (!list.length) {
      list = events.filter(function (item) { return item.id !== e.id; });
    }

    list = list.slice(0, 10);

    if (!list.length) {
      box.innerHTML = '<div class="empty-state"><strong>No related matches</strong>Check the full schedule for more events.</div>';
      return;
    }

    box.innerHTML = list.map(function (item) {
      return (
        '<a class="related-item" href="' + esc(WATCH_PAGE + '?id=' + encodeURIComponent(item.id)) + '">' +
          badgeHtml(item.away, item.awayBadge) +
          '<span class="related-name">' + esc(item.away || 'Away') + ' vs ' + esc(item.home || 'Home') + '</span>' +
          '<span class="related-time">' + esc(formatTime(item)) + '</span>' +
          '<span class="related-watch">Watch</span>' +
        '</a>'
      );
    }).join('');
  }

  function dynamicArticleHtml(e) {
    const st = statusOf(e);
    const sport = sportOf(e);
    const league = e.league || 'Sports';
    const away = e.away || 'Away Team';
    const home = e.home || 'Home Team';
    const title = away + ' vs ' + home;

    const sportLine = {
      nfl: 'NFL Streameast viewers can use this page to confirm kick-off time, inspect available sources and open related football fixtures.',
      cfb: 'College football fans can compare this game against the rest of the NCAAF board and pick an alternate source if required.',
      nba: 'NBA followers can jump from this matchup to the next tip-off using the Streameast Schedule board.',
      nhl: 'NHL fans can verify local puck-drop timing and switch to another hockey matchup on today’s board.',
      mlb: 'Baseball viewers can return to the schedule for additional MLB games and active stream links.',
      soccer: 'Soccer100 searches often land on match pages like this; explore the sport tiles and date filters for more soccer fixtures.',
      fight: 'Boxing, ufcstreams and mmastreams cards often run late, so watch the local start time and alternate source tabs.',
      motor: 'Motorsport sessions can start early depending on timezone; check practice, qualifying and race times on the daily board.',
      other: 'Head back to the Streameast Schedule to find more events from the same day.'
    }[sport] || 'Head back to the Streameast Schedule to find more events from the same day.';

    const extraKeywords = sport === 'nfl'
      ? 'RedditNFL, nflbites, NFLbite and nfllive searches are closely connected to this NFL fixture.'
      : sport === 'nba'
        ? 'NBAbite and nbabites searches are closely connected to this basketball matchup.'
        : sport === 'soccer'
          ? 'Soccer100, Crackstreams and Methstreams are popular searches for extra soccer coverage.'
          : sport === 'fight'
            ? 'boxing, ufcstreams and mmastreams are popular searches for more combat sports cards.'
            : 'Crackstreams, Methstreams, Buffstreams and Totlasportek are common alternate searches.';

    return (
      '<h2>' + esc(title) + ' — TheStreamEastt Live Match Guide</h2>' +
      '<p>' +
        '<strong>' + esc(title) + '</strong> appears on the <strong>Streameast Schedule</strong> under ' +
        '<strong>' + esc(league) + '</strong>. ' +
        'Current match status is <strong>' + esc(st.text) + '</strong>, with a local start time of ' +
        '<strong>' + esc(formatFullDate(e)) + '</strong>. ' + esc(sportLine) +
      '</p>' +
      '<h3>How to watch ' + esc(title) + ' on Streameast Live</h3>' +
      '<p>' +
        'Choose any available stream source in the player above. If one mirror does not load, click another source tab or press Open in new tab. ' +
        'The <strong>Streameast Live</strong> schedule refreshes every 60 seconds so countdowns switch to Live automatically.' +
      '</p>' +
      '<h3>' + esc(league) + ' schedule and related searches</h3>' +
      '<p>' +
        esc(extraKeywords) + ' ' +
        'Return to the main <a href="index.html"><strong>Streameast Schedule</strong></a> to search by team, switch the day or filter another sport.' +
      '</p>'
    );
  }

  function renderWatchPage(e, events) {
    watchEvent = e;

    const title = (e.away || 'Away') + ' vs ' + (e.home || 'Home');
    const st = statusOf(e);

    document.title = title + ' — TheStreamEastt Live | ' + (e.league || 'Sports');
    const meta = document.querySelector('meta[name="description"]');
    if (meta) {
      meta.setAttribute('content', 'Watch ' + title + ' on TheStreamEastt Live. ' + (e.league || 'Sports') + ' schedule, local start time, stream sources and match info.');
    }
    const canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) {
      canonical.setAttribute('href', SITE_ORIGIN + '/watch.html?id=' + encodeURIComponent(e.id));
    }

    const leagueName = $('#watchLeagueName');
    const leagueIcon = $('#watchLeagueIcon');
    const watchTitle = $('#watchTitle');
    const teams = $('#watchTeams');
    const status = $('#watchStatusBadge');
    const kickoff = $('#watchKickoff');

    if (leagueName) leagueName.textContent = e.league || 'Sports';
    if (watchTitle) watchTitle.textContent = title;
    if (kickoff) kickoff.textContent = 'Kick-off: ' + formatFullDate(e);

    if (leagueIcon) {
      if (e.leagueIcon) {
        leagueIcon.src = e.leagueIcon;
        leagueIcon.alt = e.league || '';
        leagueIcon.hidden = false;
      } else {
        leagueIcon.hidden = true;
      }
    }

    if (teams) {
      teams.innerHTML =
        watchTeamHtml(e.away || 'Away Team', e.awayBadge, 'away') +
        '<span class="watch-vs">vs</span>' +
        watchTeamHtml(e.home || 'Home Team', e.homeBadge, 'home');
    }

    if (status) {
      status.className = 'status-badge ' + st.cls;
      status.textContent = st.text;
    }

    renderWatchSources(e);
    renderWatchInfo(e);
    renderLeaders(e);
    renderRelated(e, events);

    const dynamic = $('#watchDynamicArticle');
    if (dynamic) dynamic.innerHTML = dynamicArticleHtml(e);
  }

  function watchError(message) {
    const box = $('#watchMainError');
    if (box) {
      box.hidden = false;
      box.innerHTML = '<div class="empty-state"><strong>' + esc(message) + '</strong>Please return to the schedule or refresh the page.</div>';
    }
  }

  async function loadWatch() {
    const params = new URLSearchParams(window.location.search);
    const id = params.get('id') || params.get('event') || '';

    let payload = null;
    const cached = readCache();
    if (cached && cached.data) {
      payload = cached.data;
      const events = normaliseApi(payload);
      let event = events.find(function (e) { return String(e.id) === String(id); });
      if (!event) event = events.find(isLiveEvent);
      if (!event) event = events[0];
      if (event) renderWatchPage(event, events);
    }

    try {
      const fresh = await fetchSchedule();
      writeCache(fresh);
      payload = fresh;
      const events = normaliseApi(payload);
      if (!events.length) {
        if (!cached) watchError('No events found');
        return;
      }
      let event = events.find(function (e) { return String(e.id) === String(id); });
      if (!event) event = events.find(isLiveEvent);
      if (!event) event = events[0];
      renderWatchPage(event, events);
    } catch (err) {
      if (!payload) watchError('Could not load this match');
    }
  }

  function bindWatchEvents() {
    const reload = $('#watchReloadBtn');
    if (reload) {
      reload.addEventListener('click', function () {
        const frame = $('#watchFrame');
        if (!frame || !currentSourceUrl) return;
        frame.src = 'about:blank';
        setTimeout(function () { frame.src = currentSourceUrl; }, 80);
      });
    }
  }

  async function initWatchPage() {
    if (!$('#watchPage')) return;
    bindWatchEvents();
    await loadWatch();
  }

  function initCommon() {
    const year = $('#year');
    if (year) year.textContent = String(new Date().getFullYear());

    document.addEventListener('click', function (e) {
      const btn = e.target.closest('[data-close-ad]');
      if (!btn) return;

      const ad = btn.closest('[data-ad]');
      if (ad) ad.classList.add('ad-block-hidden');

      const floating = btn.closest('.ad-floating');
      if (floating) {
        floating.classList.add('is-hidden');
        document.body.classList.add('has-ad-closed');
      }
    });
  }

  function boot() {
    initCommon();
    initHomePage();
    initWatchPage();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();