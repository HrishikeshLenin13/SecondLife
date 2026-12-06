import { FrameDisplay } from './compat.mjs';
import { QrCode } from './vendor/qrcode.mjs';
import { TaskDashboard } from './task-dashboard.mjs';
import { DeskBoard } from './desk.mjs';
import { FileShelf } from './files.mjs';
import { ControlSurface } from './controls.mjs';
import { DisplayPeer } from './peer.mjs';

const $ = (id) => document.getElementById(id);
const role = document.body.dataset.role;
const video = $('video');
let session = null, peer = null, stream = null, previousStats = null;
let controls = null, disconnectTimer = null, frameDisplay = null;
let wakeLock = null, wantAwake = false;
let canOpenRecordingSettings = false;
let generation = 0, pollTimer = null, lastState = null, statsTimer = null;

function status(text, error = false) {
  const el = role === 'viewer' && !$('receiver-card').hidden ? $('receiver-status') : $('status');
  el.textContent = text;
  el.classList.toggle('error', error);
}
function show(id, visible = true) { $(id).hidden = !visible; }
function badge(id, label, active) {
  const el = $(id);
  const dot = document.createElement('span');
  dot.className = 'dot' + (active ? '' : ' dim');
  el.replaceChildren(dot, document.createTextNode(' ' + label));
}
async function api(path, { body, secret, keepalive = false } = {}) {
  const controller = keepalive ? null : new AbortController();
  const timer = controller && setTimeout(() => controller.abort(), 9000);
  try {
    const res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(secret ? { Authorization: 'Bearer ' + secret } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store', keepalive, signal: controller?.signal,
    });
    if (!res.ok) {
      const result = await res.json().catch(() => ({}));
      throw Object.assign(new Error(result.error || 'Request failed.'), { status: res.status });
    }
    return await res.json();
  } catch (error) {
    if (error instanceof TypeError || error.name === 'AbortError') {
      throw new Error(role === 'host'
        ? 'Cannot reach SecondLife. Open Start on Wi-Fi on this computer, keep its window open, then reload this page.'
        : 'Cannot reach the host. Check that both devices are on the same Wi-Fi, then open a fresh invitation.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
function endpoint(action, current = session) {
  if (!current) throw new Error('No active session.');
  return '/api/session/' + current.id + '/' + action;
}
function control(action, data, current = session) {
  return api(endpoint(action, current), { body: data, secret: current.secret });
}
function terminateSignal(current) {
  if (current) return api(endpoint('close', current), { body: {}, secret: current.secret, keepalive: true }).catch(() => {});
}
function createFrameDisplay(current) {
  return new FrameDisplay({
    url: endpoint('frame', current), secret: current.secret, video, image: $('frame-image'),
    onFrame: (width, height) => {
      if (session !== current) return;
      const id = role === 'host' ? 'stream-badge' : 'receiver-state';
      if (role === 'viewer' && !$('placeholder').hidden) status('Receiving the shared display.');
      if ($(id).textContent.trim() !== 'LIVE') badge(id, 'LIVE', true);
      show('placeholder', false);
      const quality = width ? width + ' × ' + height + ' · Compatibility' : 'Compatibility display';
      if ($('quality').textContent !== quality) $('quality').textContent = quality;
      if ($('fullscreen')) $('fullscreen').disabled = false;
    },
    onError: error => {
      if (session === current) void finish(error.message, true);
    },
  });
}
const channelLabels = { desk: 'secondlife-desk-v1', controls: 'secondlife-midi-v1', files: 'secondlife-files-v1' };

function attachChannel(capability, channel) {
  if (capability === 'desk') return new DeskBoard($('desk-board'), role, channel, status);
  return capability === 'files' ? new FileShelf($('file-shelf'), channel) : new ControlSurface(role, channel, status);
}

function setupPeer() {
  if (peer) return peer;
  const current = session;
  let attemptedRecovery = false;
  peer = new DisplayPeer({
    role: ['display', 'display-compat', 'speakers'].includes(current.capability) ? role : (role === 'host' ? 'viewer' : 'host'),
    send: (message) => control('signal', message, current),
    onStream: (media) => {
      if (session !== current) return;
      video.muted = true;
      video.playsInline = true;
      video.srcObject = media;
      video.hidden = false;
      if (role === 'host' && current.capability === 'camera') show('studio', true);
      show('placeholder', false);
      if ($('fullscreen')) $('fullscreen').disabled = current.capability === 'speakers';
      if (['speakers', 'microphone'].includes(current.capability)) {
        $('listen-audio').hidden = false;
        return;
      }
      const promptPlay = () => { if (session === current) status('Tap the video play button to view.'); };
      video.play().catch(promptPlay);
      // Some browser engines need a second play request after the first decoded track arrives.
      video.addEventListener('loadedmetadata', () => {
        if (session === current && video.paused) video.play().catch(promptPlay);
      }, { once: true });
    },
    onConnection: (state) => {
      if (!session || session !== current) return;
      const id = role === 'host' ? 'stream-badge' : 'receiver-state';
      badge(id, state.toUpperCase(), state === 'connected');
      if (state === 'connected') {
        clearTimeout(disconnectTimer);
        disconnectTimer = null;
        attemptedRecovery = false;
        if (role === 'viewer' && current.capability === 'display') show('refresh-video');
        status('Connected directly to your paired device.');
        return;
      }
      if (state === 'closed') { void finish('Connection closed.', true); return; }
      if (state !== 'disconnected' && state !== 'failed') return;
      if (state === 'failed' && !(peer.everConnected && current.capability === 'display')) {
        void finish('Connection ended. Create a fresh invitation to reconnect.', true); return;
      }
      status('Connection interrupted. Reconnecting…', true);
      if (!disconnectTimer) disconnectTimer = setTimeout(() => {
        if (session === current) void finish('Device disconnected. Capture stopped.', true);
      }, 15_000);
      if (current.capability === 'display' && peer.everConnected && !attemptedRecovery) {
        attemptedRecovery = true;
        void peer.refreshDisplay().catch(() => { /* The disconnect deadline still applies. */ });
      }
    },
    onError: (error) => { if (session === current) void finish('Signaling failed: ' + error.message, true); },
  });
  if (channelLabels[current.capability] && role === 'host') {
    peer.pc.ondatachannel = ({ channel }) => {
      if (channel.label !== channelLabels[current.capability] || controls || session !== current) { channel.close(); return; }
      controls = attachChannel(current.capability, channel);
    };
  }
  return peer;
}

function releaseWakeLock() {
  wantAwake = false;
  void wakeLock?.release().catch(() => {});
  wakeLock = null;
  if ($('wake')) {
    $('wake').setAttribute('aria-pressed', 'false');
    $('wake').textContent = 'Keep screen awake';
  }
}

async function requestWakeLock() {
  if (!wantAwake || !session || document.visibilityState !== 'visible') return;
  try {
    const lock = await navigator.wakeLock.request('screen');
    if (!wantAwake || !session) { await lock.release(); return; }
    wakeLock = lock;
    $('wake').setAttribute('aria-pressed', 'true');
    $('wake').textContent = 'Allow screen sleep';
    lock.addEventListener('release', () => {
      if (wakeLock === lock) {
        wakeLock = null;
        $('wake').setAttribute('aria-pressed', 'false');
        $('wake').textContent = 'Keep screen awake';
      }
    }, { once: true });
  } catch (error) {
    releaseWakeLock();
    status('Screen wake lock unavailable: ' + error.message, true);
  }
}

let dashboard = null;

function clearMedia() {
  dashboard?.close(); dashboard = null;
  if ($('dashboard-id')) $('dashboard-id').textContent = '';
  show('dashboard', false);
  document.body.classList.remove('dashboard-active');
  releaseWakeLock();
  clearTimeout(disconnectTimer); disconnectTimer = null;
  frameDisplay?.close(); frameDisplay = null;
  controls?.close(); controls = null;
  peer?.close(); peer = null;
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    stream = null;
  }
  if ($('listen-audio')) $('listen-audio').hidden = true;
  video.srcObject = null;
  video.hidden = true;
  show('placeholder');
  if (role === 'viewer') {
    $('placeholder').querySelector('strong').textContent = 'Waiting for the host';
    $('placeholder').querySelector('span').textContent = 'Choose a source on your host computer.';
  }
  previousStats = null;
  clearInterval(statsTimer);
  statsTimer = null;
  $('quality').textContent = role === 'host' ? 'No stream yet' : 'Waiting for video';
}
async function finish(message, error = false, notify = true) {
  const current = session;
  const directFailed = role === 'host' && current?.capability === 'display' && stream &&
    (error || (!notify && peer && peer.pc.connectionState !== 'connected' && !previousStats));
  session = null;
  generation++;
  clearTimeout(pollTimer); pollTimer = null;
  lastState = null;
  clearMedia();
  if (role === 'host') {
    document.body.classList.remove('studio'); show('studio', false);
    video.controls = true;
    const canRetry = directFailed && addressSupportsSecureCapabilities($('address').value);
    show('retry-compat', Boolean(canRetry));
    if (directFailed) {
      message = canRetry
        ? 'Direct display sharing ended. Create a compatibility invitation to try again.'
        : 'Direct display sharing ended. Check both devices are on the same private Wi-Fi. Try the host in Chrome, or use compatibility display with trusted HTTPS.';
    }
    $('create').disabled = false;
    $('address').disabled = false;
    $('capability').disabled = false;
    $('display-quality').disabled = false;
    $('share').disabled = true;
    show('share'); show('source-label', false); show('share-tab', false); show('capture-feedback', false); show('stop', false);
    show('invite-panel', false); show('approval', false); show('end', false);
    $('invite').value = ''; $('code').textContent = '';
    $('open-test').removeAttribute('href'); show('open-test', false);
    badge('stream-badge', 'STANDBY', false);
  } else {
    show('refresh-video', false);
    show('capture', false);
    show('camera-options', false);
    show('wake', false);
    show('join-card'); show('receiver-card', false); show('viewer-code-panel', false); show('leave', false);
    $('join').disabled = false; $('invitation').value = ''; $('invitation').disabled = false; $('fullscreen').disabled = true;
  }
  status(message, error);
  if (role === 'viewer') openViewerInvitation();
  if (notify) await terminateSignal(current);
}

function startStats() {
  if (statsTimer) return;
  statsTimer = setInterval(async () => {
    try {
      const activePeer = peer;
      const value = await activePeer?.stats();
      if (peer !== activePeer) return;
      if (!value || !value.width || !value.height) return;
      const parts = [value.width + ' × ' + value.height];
      if (Number.isFinite(value.fps)) parts.push(Math.round(value.fps) + ' fps');
      if (previousStats && value.timestamp > previousStats.timestamp && value.bytes >= previousStats.bytes) {
        const mbps = (value.bytes - previousStats.bytes) * 8 / (value.timestamp - previousStats.timestamp) / 1000;
        parts.push(mbps.toFixed(1) + ' Mbps');
      }
      previousStats = value;
      $('quality').textContent = parts.join('  ·  ');
    } catch { /* stats are optional */ }
  }, 1500);
}

function startPolling() {
  const mine = ++generation;
  let failures = 0;
  let cursor = 0;
  async function tick() {
    if (!session || mine !== generation) return;
    const current = session;
    try {
      const result = await api(endpoint('status', current) + '?cursor=' + cursor, { secret: current.secret });
      if (!session || mine !== generation) return;
      if (['closed', 'declined'].includes(result.state)) {
        await finish(result.state === 'declined' ? 'The host declined this connection.' : 'Session ended.', false, false);
        return;
      }
      if (result.state !== lastState) {
        lastState = result.state;
        if (result.state === 'pending' && role === 'host') {
          show('invite-panel', false); $('invite').value = '';
          $('code').textContent = result.code;
          show('approval'); status('Compare the six-digit code before approving.');
        }
        if (result.state === 'approved') {
          if (current.capability === 'dashboard') {
            document.body.classList.add('dashboard-active');
            show('dashboard');
            if (role === 'host') {
              show('approval', false); show('share', false);
              $('code').textContent = '';
              $('dashboard-id').textContent = 'Session ' + current.id;
            } else {
              show('join-card', false); show('receiver-card'); show('viewer-code-panel', false);
              show('wake', Boolean(navigator.wakeLock));
            }
            dashboard = new TaskDashboard($('dashboard'), {
              postTask: card => api('/api/host/dashboard', { body: { ...card, sessionId: current.id } }),
              ask: prompt => api('/api/host/dashboard/question', { body: { ...prompt, sessionId: current.id } }),
              reply: role === 'viewer' ? choice => control('answer', choice, current) : null,
              onError: message => status(message, true),
            });
            status('Task dashboard connected.');
          } else if (role === 'host') {
            show('approval', false); $('code').textContent = '';
            if (['display', 'display-compat', 'speakers'].includes(current.capability)) {
              $('share').textContent = current.capability === 'speakers' ? 'Choose tab audio' : 'Share entire screen';
              $('share').disabled = false;
              $('share-tab').disabled = false;
              show('share-tab', current.capability !== 'speakers' && /Chrom(?:e|ium)\//.test(navigator.userAgent));
              status(current.capability === 'speakers' ? 'Choose a browser tab and include tab audio.' : 'Select Entire Screen and click the display you want to mirror. Your receiver will follow tabs and apps on that display.');
            } else {
              show('share', false);
              setupPeer(); startStats();
              status(current.capability === 'desk' ? 'Connecting the shared board…' : 'Waiting for your paired device to start its ' + current.capability + '.');
            }
          } else {
            show('join-card', false); show('receiver-card'); show('viewer-code-panel', false);
            show('wake', Boolean(navigator.wakeLock) && ['display', 'display-compat', 'speakers'].includes(current.capability));
            if (['display', 'display-compat', 'speakers'].includes(current.capability)) {
              const audioOnly = current.capability === 'speakers';
              $('placeholder').querySelector('strong').textContent = audioOnly ? 'Waiting for tab audio' : 'Waiting for screen sharing';
              $('placeholder').querySelector('span').textContent = audioOnly
                ? 'This session plays sound only. For video, choose View a computer display on the host and pair again.'
                : 'Keep this page open. On the host computer, select a screen and confirm Share.';
              status(audioOnly ? 'Paired for tab audio.' : 'Paired. Waiting for the host to share a screen.');
              if (current.capability === 'display-compat') {
                frameDisplay = createFrameDisplay(current);
                frameDisplay.startReceiver();
              }
            } else {
              if (channelLabels[current.capability]) {
                const channel = await setupPeer().startChannel(channelLabels[current.capability]);
                if (session !== current) return;
                controls = attachChannel(current.capability, channel);
                if (current.capability !== 'desk') status(current.capability === 'files' ? 'Choose a file to offer.' : 'Use the pads or sliders to send MIDI controls.');
              } else {
              show('camera-options', current.capability === 'camera');
              $('capture').textContent = 'Start ' + current.capability;
              $('capture').disabled = false;
              show('capture');
              status('Host approved. Start your ' + current.capability + ' when ready.');
              }
            }
            if (current.capability !== 'display-compat') { setupPeer(); startStats(); }
          }
        }
      }
      for (const message of result.messages) {
        if (message.type === 'stopped') {
          await finish('The host stopped sharing.', false, false); return;
        }
        try {
          await setupPeer().receive(message);
        } catch (error) {
          if (session === current) await finish('Could not negotiate the connection: ' + error.message, true);
          return;
        }
        if (mine !== generation) return;
      }
      if (dashboard && result.cards) {
        dashboard.setOnline(true);
        dashboard.render(result);
        if (failures) status('Task dashboard reconnected.');
      }
      cursor = result.cursor;
      failures = 0;
    } catch (error) {
      if (mine !== generation) return;
      failures++;
      if (dashboard && (!error.status || error.status >= 500)) {
        dashboard.setOnline(false);
        status('Connection interrupted. Retrying this dashboard…', true);
        pollTimer = setTimeout(tick, Math.min(8000, 1000 * 2 ** Math.min(failures - 1, 3)));
        return;
      }
      if (failures >= 3 || [403, 404].includes(error.status) || /expired|credential/i.test(error.message)) {
        await finish('Connection ended: ' + error.message, true); return;
      }
      status('Waiting for the host connection…', true);
    }
    if (mine === generation) pollTimer = setTimeout(tick, dashboard && document.hidden ? 4000 : 650);
  }
  void tick();
}

const presets = {
  balanced: [1280, 720, 30],
  fullhd: [1920, 1080, 30],
  smooth: [1280, 720, 60],
  sharp: [2560, 1440, 30],
  economy: [1280, 720, 15],
};

const secureCapabilities = new Set(['camera', 'microphone', 'display-compat']);

function addressSupportsSecureCapabilities(value) {
  const address = new URL(value);
  return address.protocol === 'https:' || ['127.0.0.1', 'localhost'].includes(address.hostname);
}

function sameComputer(value) {
  return ['127.0.0.1', 'localhost'].includes(new URL(value).hostname);
}

function syncCapabilitySelection() {
  const address = $('address').value;
  if (!address) return;
  const secure = addressSupportsSecureCapabilities(address);
  for (const option of $('capability').options) {
    const requiresSecure = secureCapabilities.has(option.value);
    option.disabled = requiresSecure && !secure;
    option.dataset.label ??= option.textContent;
    option.textContent = option.dataset.label + (option.disabled ? ' · HTTPS required over Wi-Fi' : '');
  }
  if ($('capability').selectedOptions[0]?.disabled) $('capability').value = 'display';
  show('display-settings', $('capability').value === 'display');
  if ($('capability').value === 'dashboard') {
    $('capability-hint').textContent = 'Track a command from this computer or send a question for your device to answer.';
    return;
  }
  if ($('capability').value === 'desk') {
    $('capability-hint').textContent = 'Draw together and send notes or links in one session. No screen or camera access needed.';
    return;
  }
  $('capability-hint').textContent = sameComputer(address)
    ? 'For testing, open the invitation in another tab on this computer.'
    : secure
      ? 'Both devices must trust the HTTPS certificate.'
      : 'For your first Wi-Fi test, choose View a computer display. Camera, microphone and compatibility display need trusted HTTPS.';
}

function monitorNotice(state) {
  if (!state) return;
  const messages = {
    starting: 'Starting the virtual monitor. You can already pair a device.',
    active: 'Virtual monitor ready. Choose SecondLife in the screen picker after pairing.',
    unavailable: 'Virtual monitor unavailable. You can still pair a device and share an existing screen or window.',
  };
  const notice = $('monitor-notice');
  let timer;
  let closed = false;
  function update(value) {
    if (closed) return;
    notice.hidden = !messages[value];
    if (notice.textContent !== messages[value]) notice.textContent = messages[value] || '';
    if (value === 'starting' || value === 'active') {
      timer = setTimeout(refresh, value === 'starting' ? 1000 : 5000);
    }
  }
  async function refresh() {
    try { update((await api('/api/host/info')).nativeDisplay); }
    catch { if (!closed) timer = setTimeout(refresh, 5000); }
  }
  addEventListener('pagehide', () => { closed = true; clearTimeout(timer); }, { once: true });
  update(state);
}

function captureFeedback(error) {
  const reasons = {
    NotAllowedError: 'Sharing was cancelled or permission was denied. Choose a source in the picker and confirm Share. Your device is still paired.',
    NotReadableError: 'The browser could not read the selected screen. Try another window or browser tab. Your device is still paired.',
    InvalidStateError: 'Bring this host tab to the front, then click the share button again.',
    NotFoundError: 'The browser reported no capture sources. On the computer with the display, use a desktop browser and check whether its picker lists a screen. Your device is still paired.',
    AbortError: 'Capture was interrupted. Choose a screen again when you are ready.',
    NotSupportedError: 'This browser cannot capture a display here. Open the host in a desktop browser that supports screen sharing.',
  };
  const audioOnly = session?.capability === 'speakers';
  if (audioOnly && error.name === 'NotFoundError') {
    reasons.NotFoundError = 'No tab audio source was available. In desktop Chrome, open a tab playing sound and select it in the picker. To mirror the desktop, end this session and choose View a computer display.';
  }
  $('capture-reason').textContent = reasons[error.name] || 'The browser could not start capture (' + (error.name || 'unknown error') + '). Try another window.';
  $('capture-help').open = false;
  const permissionHelp = !audioOnly && ['NotAllowedError', 'NotReadableError', 'NotFoundError'].includes(error.name);
  show('capture-help', permissionHelp && (canOpenRecordingSettings || /Mac/i.test(navigator.platform)));
  show('recording-settings', permissionHelp && canOpenRecordingSettings);
  $('settings-result').textContent = '';
  show('capture-feedback');
}

async function hostInit() {
  $('recording-settings').addEventListener('click', async () => {
    const button = $('recording-settings');
    button.disabled = true;
    try {
      await api('/api/host/recording-settings', { body: {} });
      $('settings-result').textContent = 'Check the browser running this host in System Settings, then return here to share. If macOS asks you to quit the browser, reopen it and pair again.';
    } catch (error) {
      $('capture-help').open = true;
      $('settings-result').textContent = error.message;
    } finally { button.disabled = false; }
  });
  $('display-quality').addEventListener('change', async () => {
    const current = session;
    const track = stream?.getVideoTracks()[0];
    if (current?.capability !== 'display' || !track) return;
    const [width, height, fps] = presets[$('display-quality').value];
    const select = $('display-quality');
    select.disabled = true;
    try {
      await track.applyConstraints({ width: { max: width }, height: { max: height }, frameRate: { max: fps } });
      if (session === current) status('Capture quality updated.');
    } catch { if (session === current) status('This display cannot apply that quality setting. Sharing continues.', true); }
    finally { if (session === current) select.disabled = false; }
  });
  $('retry-compat').addEventListener('click', () => {
    $('capability').value = 'display-compat';
    syncCapabilitySelection();
    $('create').click();
  });
  $('capability').addEventListener('change', () => {
    show('retry-compat', false);
    syncCapabilitySelection();
    status('Ready. Create an invitation for the selected function.');
  });
  $('address').addEventListener('change', () => {
    show('retry-compat', false);
    syncCapabilitySelection();
    status('Ready. Create an invitation for the selected device.');
  });
  $('studio').addEventListener('click', () => {
    document.body.classList.add('studio'); video.controls = false;
    $('exit-studio').focus();
  });
  const exitStudio = () => {
    document.body.classList.remove('studio'); video.controls = true;
    $('studio').focus();
  };
  $('exit-studio').addEventListener('click', exitStudio);
  addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.body.classList.contains('studio')) exitStudio();
  });
  $('create').addEventListener('click', async () => {
    show('retry-compat', false);
    $('create').disabled = true; $('address').disabled = true;
    const capability = $('capability').value;
    $('capability').disabled = true;
    $('display-quality').disabled = capability !== 'display';
    try {
      if (secureCapabilities.has(capability) && !addressSupportsSecureCapabilities($('address').value)) {
        throw new Error('Select regular display for Wi-Fi, or choose This computer to test this capability locally.');
      }
      const data = await api('/api/host/session', { body: { capability } });
      session = { id: data.id, secret: data.hostToken, capability };
      const url = new URL('/view', $('address').value);
      url.hash = data.id + '.' + data.invite;
      const qr = QrCode.encodeText(url.href, QrCode.Ecc.MEDIUM);
      const canvas = $('invite-qr');
      const scale = 5;
      canvas.width = canvas.height = (qr.size + 8) * scale;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#101010';
      for (let y = 0; y < qr.size; y++) {
        for (let x = 0; x < qr.size; x++) {
          if (qr.getModule(x, y)) ctx.fillRect((x + 4) * scale, (y + 4) * scale, scale, scale);
        }
      }
      $('invite').value = url.href;
      $('open-test').href = url.href;
      show('open-test', sameComputer($('address').value));
      $('expiry').textContent = 'Single-use invitation · expires in 10 minutes';
      show('invite-panel'); show('end');
      status('Waiting for your spare device to request pairing.');
      startPolling();
    } catch (error) { void finish(error.message, true, false); }
  });
  $('copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText($('invite').value);
      $('copy').textContent = 'Copied';
      setTimeout(() => { $('copy').textContent = 'Copy'; }, 1500);
    } catch { $('invite').select(); status('Select and copy the invitation manually.'); }
  });
  $('approve').addEventListener('click', async () => {
    try {
      $('approve').disabled = true; $('decline').disabled = true;
      await control('resolve', { approved: true });
    } catch (error) { status(error.message, true); }
    finally { $('approve').disabled = false; $('decline').disabled = false; }
  });
  $('decline').addEventListener('click', async () => {
    try { await control('resolve', { approved: false }); await finish('Receiver declined. Create a new invitation.', false, false); }
    catch (error) { status(error.message, true); }
  });
  const chooseSource = async preferTab => {
    const current = session;
    if (!current || lastState !== 'approved') return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      captureFeedback({ name: 'NotSupportedError' }); return;
    }
    $('share').disabled = true;
    $('share-tab').disabled = true;
    show('capture-feedback', false);
    try {
      const [width, height, fps] = current.capability === 'display-compat'
        ? [1280, 720, 10] : presets[$('display-quality').value];
      const media = await navigator.mediaDevices.getDisplayMedia({
        video: { displaySurface: preferTab || current.capability === 'speakers' ? 'browser' : 'monitor' },
        audio: current.capability === 'speakers',
      });
      if (session !== current) { media.getTracks().forEach((track) => track.stop()); return; }
      stream = media;
      if (current.capability === 'speakers' && !media.getAudioTracks().length) {
        media.getTracks().forEach(track => track.stop());
        stream = null;
        $('share').disabled = false;
        $('share-tab').disabled = false;
        status('Choose a browser tab and enable Share tab audio in the picker.', true);
        return;
      }
      for (const track of media.getTracks()) track.addEventListener('ended', () => { if (session === current) void finish('Screen sharing stopped.'); }, { once: true });
      // Request optional quality limits after the user has picked a source.
      // Keep the browser's native settings when a track rejects these limits.
      const track = media.getVideoTracks()[0];
      if (track && current.capability !== 'speakers') {
        try { await track.applyConstraints({ width: { max: width }, height: { max: height }, frameRate: { max: fps } }); }
        catch { /* The selected source can still be shared at its native quality. */ }
      }
      if (session !== current) return;
      if (current.capability !== 'speakers') {
        const source = track?.getSettings?.().displaySurface;
        const sourceLabels = {
          monitor: 'Sharing your entire display. Switching tabs and apps on this display is visible.',
          window: 'Sharing one window. Other apps stay outside the stream.',
          browser: 'Sharing one browser tab. Other tabs stay outside the stream.',
        };
        $('source-label').textContent = sourceLabels[source] || 'Sharing the source you selected in the browser.';
        show('source-label');
      }
      video.srcObject = media; show('placeholder', false); video.hidden = false;
      video.muted = true;
      show('share', false); show('share-tab', false); show('stop');
      badge('stream-badge', 'CONNECTING', false);
      status(current.capability === 'speakers' ? 'Starting tab audio…' : 'Starting direct video stream…');
      if (current.capability === 'display-compat') {
        frameDisplay = createFrameDisplay(current);
        frameDisplay.startSender();
        status('Sharing selected display in compatibility mode.');
      } else {
        await setupPeer().publish(media, current.capability);
        startStats();
      }
    } catch (error) {
      if (session !== current) return;
      if (stream) await finish('Could not start sharing: ' + error.message, true);
      else {
        captureFeedback(error);
        $('share').disabled = false;
        $('share-tab').disabled = false;
      }
    }
  };
  $('share').addEventListener('click', () => void chooseSource(false));
  $('share-tab').addEventListener('click', () => void chooseSource(true));
  $('stop').addEventListener('click', () => void finish('Screen sharing stopped.'));
  $('end').addEventListener('click', () => void finish('Session ended.'));
  try {
    const info = await api('/api/host/info');
    canOpenRecordingSettings = Boolean(info.recordingSettings);
    monitorNotice(info.nativeDisplay);
    const addresses = [...new Set([...info.addresses, location.origin])];
    $('address').replaceChildren(...addresses.map(value => new Option(
      value === location.origin ? 'This computer (test)' : 'Another device on Wi-Fi · ' + new URL(value).hostname, value
    )));
    syncCapabilitySelection();
    $('address').disabled = false; $('capability').disabled = false; $('create').disabled = false;
    $('network-notice').textContent = info.secure ? 'HTTPS is enabled. Connect only using a certificate trusted by both devices.' :
      info.lan ? 'LAN preview: use only on a trusted private network. WebRTC media is encrypted, but HTTP signaling is not protected from network interception.' :
      'Loopback mode: test in another browser tab on this computer. Restart with --lan to enable spare devices.';
    status(info.lan && !info.addresses.length
      ? 'No Wi-Fi address found. You can test on this computer now. To pair another device, connect to Wi-Fi and restart the host.'
      : 'Host ready. Create an invitation to begin.');
  } catch (error) { status(error.message, true); }
}

function readInvitation(value) {
  const url = new URL(value, location.origin);
  if (url.origin !== location.origin || url.pathname !== '/view') throw new Error('Open the invitation link directly on this device.');
  const match = url.hash.match(/^#([a-f0-9]{24})\.([A-Za-z0-9_-]{32})$/);
  if (!match) throw new Error('The invitation link is incomplete or invalid.');
  return { id: match[1], invite: match[2] };
}

async function viewerJoin(value) {
  $('join').disabled = true;
  $('invitation').disabled = true;
  try {
    const { id, invite } = readInvitation(value);
    const data = await api('/api/session/' + id + '/join', { body: { invite } });
    session = { id, secret: data.viewerToken, capability: data.capability };
    $('invitation').value = '';
    $('viewer-code').textContent = data.code;
    show('viewer-code-panel'); show('leave');
    status('Pairing for ' + data.capability + '. Waiting for host approval…');
    startPolling();
  } catch (error) { status(error.message, true); $('join').disabled = false; $('invitation').disabled = false; }
}
async function startDeviceCapture() {
  const current = session;
  if (!current || lastState !== 'approved' || !['camera', 'microphone'].includes(current.capability)) return;
  const camera = current.capability === 'camera';
  $('capture').disabled = true;
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Open a trusted HTTPS invitation on this device.');
    const media = await navigator.mediaDevices.getUserMedia({
      video: camera ? { facingMode: { ideal: $('camera-facing').value }, width: { ideal: 1280 } } : false,
      audio: !camera,
    });
    if (session !== current) { media.getTracks().forEach(track => track.stop()); return; }
    stream = media;
    for (const track of media.getTracks()) track.addEventListener('ended', () => {
      if (session === current) void finish('Device capture ended.');
    }, { once: true });
    // Local monitoring of the microphone would cause acoustic feedback.
    if (camera) { video.srcObject = media; video.hidden = false; show('placeholder', false); }
    else $('placeholder').querySelector('strong').textContent = 'Microphone active';
    show('capture', false);
    show('camera-options', false);
    await setupPeer().publish(media, current.capability);
    status('Sharing your ' + current.capability + '. Disconnect to stop.');
  } catch (error) {
    if (current !== session) return;
    if (stream) await finish(error.message, true);
    else { $('capture').disabled = false; status(error.message, true); }
  }
}

function openViewerInvitation() {
  if (!location.hash) return;
  if (session) {
    status('A new invitation is waiting. Disconnect to open it.');
    return;
  }
  $('invitation').value = location.href;
  history.replaceState(null, '', '/view');
  status('Invitation ready. Tap Request connection.');
}

function viewerInit() {
  $('refresh-video').addEventListener('click', async () => {
    const current = session;
    if (current?.capability !== 'display' || !peer) return;
    try {
      if (video.srcObject) {
        const media = video.srcObject;
        video.srcObject = null;
        video.srcObject = media;
        void video.play().catch(() => {});
      }
      const refreshed = await peer.refreshDisplay();
      if (session === current) status(refreshed ? 'Refreshing the video connection…' : 'Playback resumed.');
    } catch { if (session === current) status('Video refresh failed. Disconnect and pair again.', true); }
  });
  $('wake').addEventListener('click', () => {
    if (wantAwake) releaseWakeLock();
    else { wantAwake = true; void requestWakeLock(); }
  });
  document.addEventListener('visibilitychange', () => {
    if (wantAwake && !wakeLock) void requestWakeLock();
  });
  $('capture').addEventListener('click', () => void startDeviceCapture());
  $('join-form').addEventListener('submit', (event) => { event.preventDefault(); void viewerJoin($('invitation').value); });
  $('leave').addEventListener('click', () => void finish('Connection cancelled.'));
  $('disconnect').addEventListener('click', () => void finish('Disconnected.'));
  $('fullscreen').addEventListener('click', async () => {
    try {
      const wrapper = video.parentElement;
      if (wrapper.requestFullscreen) await wrapper.requestFullscreen();
      else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
      else status('Fullscreen is not available in this browser.');
    } catch { status('Fullscreen is not available in this browser.'); }
  });
  addEventListener('hashchange', openViewerInvitation);
  openViewerInvitation();
}

addEventListener('pagehide', () => {
  const current = session;
  session = null; generation++;
  clearTimeout(pollTimer); clearMedia();
  void terminateSignal(current);
});

$('listen-audio').addEventListener('click', async () => {
  const current = session;
  video.muted = false;
  try {
    await video.play();
    if (session === current) {
      $('listen-audio').hidden = true;
      status(current.capability === 'speakers' ? 'Playing shared tab audio.' : 'Playing the shared microphone.');
    }
  } catch {
    if (session === current) status('Playback did not start. Tap Listen again.', true);
  }
});

if (role === 'host') void hostInit();
else viewerInit();
