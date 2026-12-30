import Hls from 'hls.js';

const WAIT = 15000, MOST = 8;

// Plays one channel, working through its streams until one shows a picture.
// Safari gets its built-in player first: it is the most reliable there, and doesn't need CORS headers.
export function createPlayer(video, on) {
  const apple = /^Apple/.test(navigator.vendor) && !!video.canPlayType('application/vnd.apple.mpegurl');
  const EVENTS = ['onplaying', 'ontimeupdate', 'onloadeddata', 'onerror'];
  let hls = null, timer = 0, turn = 0;

  function stop() {
    turn++; clearTimeout(timer); hls?.destroy(); hls = null;
    for (const e of EVENTS) video[e] = null;
    video.pause(); video.removeAttribute('src'); video.load();
  }
  function play(streams) {
    const ways = apple ? ['native', 'hls'] : ['hls'];
    const tries = ways.flatMap(way => streams.map(s => ({ way, url: s.u }))).filter(t => t.way === 'native' || Hls.isSupported());
    // Keep a place for hls.js when a channel has many streams
    run(tries.length > MOST ? [...tries.slice(0, MOST - 2), ...tries.filter(t => t.way === 'hls').slice(0, 2)] : tries, 0, false, []);
  }
  function run(tries, i, again, why) {
    stop();
    const me = turn, live = () => me === turn;
    if (i >= tries.length) return on.fail(why);
    const { way, url } = tries[i];
    let shown = false, healed = false;

    const lost = reason => {
      if (!live()) return;
      if (shown && !again) return run(tries, i, true, why);
      run(tries, i + 1, false, [...why, `${way}: ${reason}`]);
    };
    // Any sign of a picture counts, so the snow can never cover a channel that is playing.
    const picture = () => { if (!live() || shown) return; shown = true; clearTimeout(timer); on.playing(); };
    const start = () => video.play().catch(async e => {
      if (!live() || e.name !== 'NotAllowedError') return;
      // Browsers refuse sound without a recent click. Silent playback is usually still fine.
      if (video.muted) return ask();
      video.muted = true;
      try { await video.play(); if (live()) on.muted(); } catch (e2) { if (live()) { video.muted = false; if (e2.name === 'NotAllowedError') ask(); } }
    });
    const ask = () => { clearTimeout(timer); shown = true; on.blocked(); };

    if (!again) on.tuning(i, tries.length);
    video.onplaying = video.onloadeddata = picture;
    video.ontimeupdate = () => { if (video.currentTime > 0) picture(); };
    timer = setTimeout(() => lost('no picture after 15 seconds'), WAIT);

    if (way === 'native') {
      video.onerror = () => lost(video.error?.message || `error ${video.error?.code}`);
      video.src = url;
      return start(); // right away, while the click still counts as permission for sound
    }
    const quick = { default: { maxTimeToFirstByteMs: 9000, maxLoadTimeMs: 12000, timeoutRetry: { maxNumRetry: 0, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 1, retryDelayMs: 600, maxRetryDelayMs: 2000 } } };
    hls = new Hls({ manifestLoadPolicy: quick, capLevelToPlayerSize: true, backBufferLength: 30 });
    hls.on(Hls.Events.MANIFEST_PARSED, () => { if (live() && video.paused) start(); });
    hls.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal || !live()) return;
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !healed) { healed = true; return hls.recoverMediaError(); }
      const code = d.response?.code;
      lost(d.details + (code ? ` (HTTP ${code})` : d.type === Hls.ErrorTypes.NETWORK_ERROR ? ' (unreachable, or not allowed on other sites)' : ''));
    });
    hls.loadSource(url); hls.attachMedia(video);
    start();
  }
  return { play, stop };
}
