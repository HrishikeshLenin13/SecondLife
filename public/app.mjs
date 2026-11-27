import { QrCode } from './vendor/qrcode.mjs';
import { DisplayPeer } from './peer.mjs';

const $ = (id) => document.getElementById(id);
const role = document.body.dataset.role;
const video = $('video');
let session = null, peer = null, stream = null, previousStats = null;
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
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(secret ? { Authorization: 'Bearer ' + secret } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store', keepalive, signal: keepalive ? undefined : AbortSignal.timeout(9000),
  });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || 'Request failed.');
  return result;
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
function setupPeer() {
  if (peer) return peer;
  const current = session;
  peer = new DisplayPeer({
    role,
    send: (message) => control('signal', message, current),
    onStream: (media) => {
      video.srcObject = media;
      video.hidden = false;
      show('placeholder', false);
      $('fullscreen').disabled = false;
      video.play().catch(() => status('Tap the video play button to view.'));
    },
    onConnection: (state) => {
      if (!session || session !== current) return;
      const id = role === 'host' ? 'stream-badge' : 'receiver-state';
      badge(id, state.toUpperCase(), state === 'connected');
      if (state === 'connected') status('Connected directly to your paired device.');
      if (state === 'failed' || state === 'closed') void finish('Connection ended. Create a fresh invitation to reconnect.', true);
      if (state === 'disconnected') status('Connection interrupted. Waiting for the network…', true);
    },
    onError: (error) => { if (session === current) void finish('Signaling failed: ' + error.message, true); },
  });
  return peer;
}

function clearMedia() {
  peer?.close(); peer = null;
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
    stream = null;
  }
  video.srcObject = null;
  video.hidden = true;
  show('placeholder');
  previousStats = null;
  clearInterval(statsTimer);
  statsTimer = null;
  $('quality').textContent = role === 'host' ? 'No stream yet' : 'Waiting for video';
}
async function finish(message, error = false, notify = true) {
  const current = session;
  session = null;
  generation++;
  clearTimeout(pollTimer); pollTimer = null;
  lastState = null;
  clearMedia();
  if (role === 'host') {
    $('create').disabled = false;
    $('address').disabled = false;
    $('share').disabled = true;
    show('share'); show('stop', false);
    show('invite-panel', false); show('approval', false); show('end', false);
    $('invite').value = ''; $('code').textContent = '';
    badge('stream-badge', 'STANDBY', false);
  } else {
    show('join-card'); show('receiver-card', false); show('viewer-code-panel', false); show('leave', false);
    $('join').disabled = false; $('invitation').value = ''; $('invitation').disabled = false; $('fullscreen').disabled = true;
  }
  status(message, error);
  if (notify) await terminateSignal(current);
}

function startStats() {
  if (statsTimer) return;
  statsTimer = setInterval(async () => {
    try {
      const value = await peer?.stats();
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
  async function tick() {
    if (!session || mine !== generation) return;
    const current = session;
    try {
      const result = await api(endpoint('status', current), { secret: current.secret });
      if (!session || mine !== generation) return;
      failures = 0;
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
          if (role === 'host') {
            show('approval', false); $('code').textContent = '';
            $('share').disabled = false;
            status('Device approved. Choose a screen or window to begin.');
          } else {
            show('join-card', false); show('receiver-card'); show('viewer-code-panel', false);
            status('Host approved your device. Waiting for the display.');
            setupPeer(); startStats();
          }
        }
      }
      for (const message of result.messages) {
        if (message.type === 'stopped') {
          await finish('The host stopped sharing.', false, false); return;
        }
        await setupPeer().receive(message);
      }
    } catch (error) {
      if (mine !== generation) return;
      failures++;
      if (failures >= 3 || /expired|credential/i.test(error.message)) {
        await finish('Connection ended: ' + error.message, true); return;
      }
      status('Waiting for the host connection…', true);
    }
    if (mine === generation) pollTimer = setTimeout(tick, 650);
  }
  void tick();
}

async function hostInit() {
  $('create').addEventListener('click', async () => {
    $('create').disabled = true; $('address').disabled = true;
    try {
      const data = await api('/api/host/session', { body: {} });
      session = { id: data.id, secret: data.hostToken };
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
  $('share').addEventListener('click', async () => {
    const current = session;
    if (!current || lastState !== 'approved') return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      status('Display capture is unavailable. Open the host on localhost using a supported desktop browser.', true); return;
    }
    $('share').disabled = true;
    try {
      const media = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30, max: 60 }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      if (session !== current) { media.getTracks().forEach((track) => track.stop()); return; }
      stream = media;
      for (const track of media.getTracks()) track.addEventListener('ended', () => { if (session === current) void finish('Screen sharing stopped.'); }, { once: true });
      video.srcObject = media; show('placeholder', false); video.hidden = false;
      show('share', false); show('stop');
      badge('stream-badge', 'CONNECTING', false);
      status('Starting direct video stream…');
      await setupPeer().publish(media);
      startStats();
    } catch (error) {
      if (session !== current) return;
      if (stream) await finish('Could not start sharing: ' + error.message, true);
      else { status('No screen selected. You can try again.', true); $('share').disabled = false; }
    }
  });
  $('stop').addEventListener('click', () => void finish('Screen sharing stopped.'));
  $('end').addEventListener('click', () => void finish('Session ended.'));
  try {
    const info = await api('/api/host/info');
    const addresses = info.addresses.length ? info.addresses : [location.origin];
    $('address').replaceChildren(...addresses.map((value) => new Option(value, value)));
    $('address').disabled = false; $('create').disabled = false;
    $('network-notice').textContent = info.secure ? 'HTTPS is enabled. Connect only using a certificate trusted by both devices.' :
      info.lan ? 'LAN preview: use only on a trusted private network. WebRTC media is encrypted, but HTTP signaling is not protected from network interception.' :
      'Loopback mode: test in another browser tab on this computer. Restart with --lan to enable spare devices.';
    status('Host ready. Create an invitation to begin.');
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
    session = { id, secret: data.viewerToken };
    $('invitation').value = '';
    $('viewer-code').textContent = data.code;
    show('viewer-code-panel'); show('leave');
    status('Waiting for host approval…');
    startPolling();
  } catch (error) { status(error.message, true); $('join').disabled = false; $('invitation').disabled = false; }
}
function viewerInit() {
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
  function openInvitation() {
    if (!location.hash || session) return;
    $('invitation').value = location.href;
    history.replaceState(null, '', '/view');
    status('Invitation ready. Tap Request connection.');
  }
  addEventListener('hashchange', openInvitation);
  openInvitation();
}

addEventListener('pagehide', () => {
  const current = session;
  session = null; generation++;
  clearTimeout(pollTimer); clearMedia();
  void terminateSignal(current);
});

if (role === 'host') void hostInit();
else viewerInit();
