export function renderAdminHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>neg.dev Heiland Bridge</title>
  <style>
    :root {
      --bg: #0f1011;
      --panel: #17191b;
      --panel-2: #1f2225;
      --border: #2c3136;
      --text: #eceff1;
      --muted: #8c959f;
      --accent: #d4a359;
      --ok: #3fb950;
      --warn: #d29922;
      --err: #f85149;
      --led-off: #272b2f;
      --led-on: #f59e0b;
      --led-blink: #f85149;
    }
    body.darkroom {
      --bg: #050000;
      --panel: #0e0202;
      --panel-2: #160303;
      --border: #3a0b0b;
      --text: #e03c3c;
      --muted: #8f2626;
      --accent: #ff4444;
      --ok: #d63636;
      --warn: #c72e2e;
      --err: #ff2222;
      --led-off: #240606;
      --led-on: #ff3030;
      --led-blink: #ff6b6b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      background: var(--bg);
      color: var(--text);
      font-size: 13px;
      line-height: 1.45;
    }
    header {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 18px;
      border-bottom: 1px solid var(--border);
      background: var(--panel);
    }
    .brand { display: flex; align-items: baseline; gap: 10px; }
    .brand h1 { margin: 0; font-size: 15px; letter-spacing: 0.08em; text-transform: uppercase; }
    .brand .serial { color: var(--muted); font-size: 12px; }
    .badges { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 3px 9px;
      border: 1px solid var(--border);
      border-radius: 3px;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      background: var(--panel-2);
    }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--muted); }
    .dot.ok { background: var(--ok); }
    .dot.warn { background: var(--warn); }
    .dot.err { background: var(--err); }
    main {
      max-width: 1120px;
      margin: 0 auto;
      padding: 16px;
      display: grid;
      gap: 14px;
    }
    .card {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: 4px;
      overflow: hidden;
    }
    .card-hd {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 12px;
      background: var(--panel-2);
      border-bottom: 1px solid var(--border);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--muted);
    }
    .card-bd { padding: 14px; }
    .readout {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 10px;
    }
    @media (max-width: 640px) {
      .readout { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    .metric {
      border: 1px solid var(--border);
      border-radius: 3px;
      padding: 12px;
      background: var(--bg);
    }
    .metric .lbl { font-size: 10px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.08em; }
    .metric .val { font-size: 28px; font-weight: 700; margin-top: 2px; color: var(--text); }
    .metric .val.accent { color: var(--accent); }
    .zone-wrap { margin-top: 14px; }
    .zone-bar {
      display: grid;
      grid-template-columns: repeat(11, minmax(0, 1fr));
      gap: 4px;
      margin-top: 6px;
      align-items: end;
    }
    .zone-col {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
    }
    .zone-lbl {
      font-size: 9px;
      line-height: 1;
      color: var(--muted);
    }
    .zone-lbl.on { color: var(--led-on); font-weight: 700; }
    .zone-lbl.blink { color: var(--led-blink); font-weight: 700; }
    .led {
      display: flex;
      overflow: hidden;
      width: 100%;
      height: 18px;
      border-radius: 2px;
      background: var(--led-off);
      border: 1px solid var(--border);
    }
    .led.lit { border-color: var(--led-on); }
    .led.lit-blink { border-color: var(--led-blink); }
    .led-half {
      flex: 1;
      height: 100%;
    }
    .led-half.on { background: var(--led-on); }
    .led-half.blink {
      background: var(--led-blink);
      animation: blink 0.55s steps(2, start) infinite;
    }
    @keyframes blink { to { opacity: 0.2; } }
    button {
      font: inherit;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      padding: 6px 10px;
      border-radius: 3px;
      border: 1px solid var(--border);
      background: var(--panel-2);
      color: var(--text);
      cursor: pointer;
    }
    button:hover { border-color: var(--accent); }
    button.active { border-color: var(--accent); color: var(--accent); background: var(--bg); }
    button.primary { border-color: var(--accent); color: var(--accent); }
    button.danger { border-color: var(--err); color: var(--err); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    input[type="url"] {
      width: 100%;
      font: inherit;
      padding: 6px 8px;
      background: var(--bg);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 3px;
    }
    label.field { display: block; margin-bottom: 10px; }
    label.field span { display: block; font-size: 11px; color: var(--muted); margin-bottom: 3px; text-transform: uppercase; }
    .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .claim-box {
      margin-top: 12px;
      padding: 14px;
      border: 1px dashed var(--accent);
      background: var(--bg);
      border-radius: 3px;
      text-align: center;
    }
    .claim-code { font-size: 32px; font-weight: 700; letter-spacing: 0.18em; color: var(--accent); }
    .paired-bar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .paired-status {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      font-size: 13px;
    }
    .paired-check {
      color: var(--ok);
      font-weight: 700;
      letter-spacing: 0.04em;
    }
    .error-banner {
      margin-top: 10px;
      padding: 8px 10px;
      border: 1px solid var(--err);
      background: rgba(248, 81, 73, 0.1);
      color: var(--err);
      border-radius: 3px;
      font-size: 12px;
    }
    .kv { display: grid; grid-template-columns: 150px 1fr; gap: 4px 10px; font-size: 12px; }
    .kv .k { color: var(--muted); }
    .steps { margin: 0 0 12px 18px; padding: 0; font-size: 12px; color: var(--muted); }
    .steps li { margin-bottom: 4px; }
    .steps strong { color: var(--text); }
    .tabs { display: flex; gap: 4px; }
    .tab.active { border-color: var(--accent); color: var(--accent); background: var(--bg); }
    .log-box {
      height: 290px;
      overflow-y: auto;
      background: var(--bg);
      border: 1px solid var(--border);
      border-radius: 3px;
      padding: 8px;
      font-size: 12px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .log-line { padding: 2px 0; border-bottom: 1px solid rgba(255,255,255,0.04); }
    .log-ts { color: var(--muted); margin-right: 8px; }
    .log-ok { color: var(--ok); }
    .log-warn { color: var(--warn); }
    .log-err { color: var(--err); }
    .muted { color: var(--muted); }
    a { color: var(--accent); }
    .msg { font-size: 12px; margin-top: 6px; min-height: 18px; }
    .check-row { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; font-size: 12px; }
    .diag-drawer { display: grid; gap: 14px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { text-align: left; padding: 5px 6px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-size: 10px; text-transform: uppercase; letter-spacing: 0.06em; }
  </style>
</head>
<body>
  <header>
    <div class="brand">
      <h1>neg.dev Heiland Bridge</h1>
      <span class="serial" id="serialLabel">HLND-????????</span>
    </div>
    <div class="badges">
      <span class="badge"><span class="dot" id="serialDot"></span><span id="serialBadge">SERIAL</span></span>
      <span class="badge"><span class="dot" id="cloudDot"></span><span id="cloudBadge">NOT PAIRED</span></span>
      <button id="diagToggleBtn" type="button" aria-expanded="false">Diagnostics</button>
      <button id="redSafeBtn" type="button">Red-Safe Mode</button>
    </div>
  </header>

  <main>
    <!-- Streamlined primary readout (no title bar) -->
    <section class="card">
      <div class="card-bd">
        <div class="readout">
          <div class="metric"><div class="lbl">Grade</div><div class="val accent" id="valGrade">--.-</div></div>
          <div class="metric"><div class="lbl">Time</div><div class="val" id="valTime">--.-s</div></div>
          <div class="metric"><div class="lbl">Slot</div><div class="val" id="valSlot">--</div></div>
          <div class="metric"><div class="lbl">Probe ΔD</div><div class="val" id="valDensity">--</div></div>
        </div>
        <div class="zone-wrap">
          <div class="row" style="justify-content:space-between">
            <span class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em">Zone System (0 – X)</span>
            <span id="zoneSummary" class="muted" style="font-size:11px"></span>
            <span id="modeText" class="muted" style="font-size:11px">MODE: NORMAL</span>
          </div>
          <div class="zone-bar" id="zoneBar"></div>
        </div>
      </div>
    </section>

    <!-- Streamlined pairing status / instructions -->
    <section class="card">
      <div class="card-bd">
        <div id="unpairedView">
          <ol class="steps">
            <li>Click <strong>Pair Bridge</strong> below to generate a 6-character <strong>Pairing Code</strong>.</li>
            <li>In <strong>neg.dev</strong>, open your darkroom (<strong>/equip/darkrooms</strong>) and click <strong>Pair Bridge</strong> — choose <strong>Floating</strong> (shared by all enlargers in your darkroom) or a <strong>Single Station</strong>.</li>
            <li>Enter the pairing code shown here to connect automatically.</li>
          </ol>
          <div class="row">
            <button id="pairStartBtn" class="primary" type="button">Pair Bridge</button>
          </div>
          <div id="claimBox" class="claim-box" style="display:none">
            <div class="muted" style="font-size:11px;text-transform:uppercase;letter-spacing:0.06em">Pairing Code</div>
            <div class="claim-code" id="claimCode">---</div>
            <div id="claimMeta" class="muted" style="font-size:11px;margin:4px 0 8px"></div>
            <div class="row" style="justify-content:center">
              <a id="claimLink" href="https://neg.dev/equip/darkrooms" target="_blank" rel="noreferrer">Open neg.dev/equip/darkrooms</a>
              <button id="pairCancelBtn" type="button">Cancel</button>
            </div>
          </div>
        </div>

        <div id="pairedView" style="display:none">
          <div class="paired-bar">
            <div class="paired-status">
              <span class="paired-check">✓ Paired</span>
              <span id="toolLabel" class="muted"></span>
            </div>
            <button id="unlinkBtn" class="danger" type="button">Unpair</button>
          </div>
        </div>

        <div id="cloudErrorBanner" class="error-banner" style="display:none"></div>
        <div id="pairMsg" class="msg"></div>
      </div>
    </section>

    <!-- Hidden by default; revealed via Diagnostics button -->
    <div id="diagnosticsDrawer" class="diag-drawer" style="display:none">
      <section class="card">
        <div class="card-hd">
          <span>System Diagnostics</span>
          <span id="hostText" class="muted">-</span>
        </div>
        <div class="card-bd">
          <div class="kv">
            <div class="k">Serial Number</div><div id="infoSerial">-</div>
            <div class="k">Serial Port(s)</div><div id="diagPorts">-</div>
            <div class="k">Baud / Framing</div><div id="diagBaud">-</div>
            <div class="k">Frames / Errors</div><div id="diagCounts">0 / 0</div>
            <div class="k">Last Event</div><div id="lastEvent">Listening...</div>
            <div class="k">Local URL</div><div id="diagLocalUrl">-</div>
            <div class="k">CPU Temp</div><div id="diagTemp">-</div>
            <div class="k">Memory</div><div id="diagMem">-</div>
            <div class="k">Uptime</div><div id="diagUptime">-</div>
            <div class="k">Wi-Fi RSSI</div><div id="diagWifi">-</div>
            <div class="k">OverlayFS</div><div id="diagOverlay">-</div>
            <div class="k">Firmware</div><div id="diagFw">-</div>
            <div class="k">Config Path</div><div id="diagCfgPath">-</div>
            <div class="k">Last Heartbeat</div><div id="infoHeartbeat">-</div>
            <div class="k">Queued Events</div><div id="infoQueue">0</div>
            <div class="k">Cloud Error</div><div id="infoError" class="log-err">-</div>
          </div>

          <hr style="border:none;border-top:1px solid var(--border);margin:14px 0">

          <label class="field">
            <span>neg.dev Server URL</span>
            <input type="url" id="serverUrlInput" placeholder="https://neg.dev">
          </label>
          <label class="check-row">
            <input type="checkbox" id="syncToggle">
            <span>Enable cloud sync to neg.dev</span>
          </label>
          <div class="row">
            <button id="saveCfgBtn" class="primary" type="button">Save Settings</button>
            <button id="hbBtn" type="button">Test Heartbeat</button>
          </div>
          <div id="cfgMsg" class="msg"></div>

          <hr style="border:none;border-top:1px solid var(--border);margin:14px 0">

          <div class="muted" style="font-size:11px;text-transform:uppercase;margin-bottom:6px">Exposure Simulator (No Hardware Required)</div>
          <div class="row">
            <button type="button" data-sim="base_and_burn">Base + Burn</button>
            <button type="button" data-sim="density_and_zone">Zone + Density</button>
            <button type="button" data-sim="pause">Simulate Pause</button>
          </div>
          <div id="simMsg" class="msg muted"></div>
        </div>
      </section>

      <section class="card">
        <div class="card-hd">
          <div class="tabs">
            <button type="button" class="tab active" data-tab="dialog">Parsed Dialog</button>
            <button type="button" class="tab" data-tab="raw">Raw Hex</button>
            <button type="button" class="tab" data-tab="exposures">Captured Exposures</button>
          </div>
          <div class="row">
            <button id="pauseStreamBtn" type="button">Pause Log</button>
            <button id="clearLogBtn" type="button">Clear</button>
            <a href="/api/capture/download"><button type="button">Download JSONL</button></a>
          </div>
        </div>
        <div class="card-bd">
          <div id="tab-dialog" class="log-box"></div>
          <div id="tab-raw" class="log-box" style="display:none"></div>
          <div id="tab-exposures" class="log-box" style="display:none">
            <table>
              <thead>
                <tr><th>Time</th><th>Status</th><th>Slot</th><th>Grade</th><th>Planned</th><th>Actual</th><th>ΔD</th><th>Trigger</th></tr>
              </thead>
              <tbody id="expBody"></tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  </main>

  <script>
    (function () {
      const $ = (id) => document.getElementById(id);
      let activeTab = 'dialog';
      let paused = false;
      let diagOpen = false;
      let claimTimer = null;
      let claimExpiresIso = null;

      // Build 0-X split-half zone bar (11 integer boxes, half-zones span adjacent halves)
      const ZONE_ROMAN = ['0', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
      const ZONE_LABELS = [];
      for (let i = 0; i <= 20; i++) {
        const isHalf = i % 2 === 1;
        const lower = ZONE_ROMAN[Math.floor(i / 2)];
        ZONE_LABELS.push(isHalf ? lower + '½' : lower);
      }
      const zoneBar = $('zoneBar');
      const zoneCells = [];
      for (let z = 0; z <= 10; z++) {
        const col = document.createElement('div');
        col.className = 'zone-col';
        col.title = 'Zone ' + ZONE_ROMAN[z];
        const lbl = document.createElement('div');
        lbl.className = 'zone-lbl';
        lbl.textContent = ZONE_ROMAN[z];
        const box = document.createElement('div');
        box.className = 'led';
        const left = document.createElement('span');
        left.className = 'led-half';
        const right = document.createElement('span');
        right.className = 'led-half';
        box.appendChild(left);
        box.appendChild(right);
        col.appendChild(lbl);
        col.appendChild(box);
        zoneBar.appendChild(col);
        zoneCells.push({ lbl, box, left, right });
      }

      // Red-safe mode preference
      if (localStorage.getItem('negdev_darkroom_red') === '1') {
        document.body.classList.add('darkroom');
      }
      $('redSafeBtn').addEventListener('click', () => {
        document.body.classList.toggle('darkroom');
        localStorage.setItem('negdev_darkroom_red', document.body.classList.contains('darkroom') ? '1' : '0');
      });

      // Diagnostics toggle (hidden by default)
      $('diagToggleBtn').addEventListener('click', () => {
        diagOpen = !diagOpen;
        $('diagnosticsDrawer').style.display = diagOpen ? 'grid' : 'none';
        $('diagToggleBtn').classList.toggle('active', diagOpen);
        $('diagToggleBtn').textContent = diagOpen ? 'Hide Diagnostics' : 'Diagnostics';
        $('diagToggleBtn').setAttribute('aria-expanded', String(diagOpen));
      });

      // Tabs inside Diagnostics
      document.querySelectorAll('.tab').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeTab = btn.dataset.tab;
          document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b === btn));
          ['dialog', 'raw', 'exposures'].forEach((t) => {
            $('tab-' + t).style.display = t === activeTab ? 'block' : 'none';
          });
        });
      });

      $('pauseStreamBtn').addEventListener('click', () => {
        paused = !paused;
        $('pauseStreamBtn').textContent = paused ? 'Resume Log' : 'Pause Log';
      });
      $('clearLogBtn').addEventListener('click', () => {
        $('tab-dialog').innerHTML = '';
        $('tab-raw').innerHTML = '';
        $('expBody').innerHTML = '';
      });

      function fmtSlot(slot) {
        if (slot === null || slot === undefined || String(slot).trim() === '') return '--';
        if (String(slot) === '0') return 'BASE';
        return 'BURN ' + slot;
      }

      function fmtClock(ms) {
        const total = Math.max(0, Math.trunc(ms || 0));
        const m = String(Math.floor(total / 60000)).padStart(2, '0');
        const s = String(Math.floor((total % 60000) / 1000)).padStart(2, '0');
        const r = String(total % 1000).padStart(3, '0');
        return '+' + m + ':' + s + '.' + r;
      }

      function fmtUptime(sec) {
        const s = Math.floor(sec || 0);
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        return h + 'h ' + m + 'm ' + (s % 60) + 's';
      }

      function renderLiveState(state) {
        if (!state) return;
        $('valGrade').textContent = state.grade ?? '--.-';
        $('valTime').textContent = state.time ? state.time + 's' : '--.-s';
        $('valSlot').textContent = fmtSlot(state.burnSlot);
        if (state.densityRange) {
          const stops = (Number(state.densityRange) / 0.301).toFixed(1);
          $('valDensity').textContent = state.densityRange + ' (' + stops + ')';
        } else {
          $('valDensity').textContent = '--';
        }
        $('modeText').textContent = 'MODE: ' + String(state.mode || 'normal').toUpperCase();
        if (state.lastEvent) {
          $('lastEvent').textContent = state.lastEvent;
        }
        const leds = state.zoneLeds || [];
        const active = new Map(leds.map((l) => [l.index, Boolean(l.blink)]));
        for (let z = 0; z <= 10; z++) {
          const cell = zoneCells[z];
          const whole = active.has(z * 2);
          const wholeBlink = active.get(z * 2) === true;
          const lowerHalf = z > 0 && active.has(z * 2 - 1);
          const lowerBlink = z > 0 && active.get(z * 2 - 1) === true;
          const upperHalf = z < 10 && active.has(z * 2 + 1);
          const upperBlink = z < 10 && active.get(z * 2 + 1) === true;
          const leftOn = whole || lowerHalf;
          const leftBlink = wholeBlink || lowerBlink;
          const rightOn = whole || upperHalf;
          const rightBlink = wholeBlink || upperBlink;
          const anyOn = leftOn || rightOn;
          const anyBlink = leftBlink || rightBlink;

          cell.left.className = leftBlink ? 'led-half blink' : leftOn ? 'led-half on' : 'led-half';
          cell.right.className = rightBlink ? 'led-half blink' : rightOn ? 'led-half on' : 'led-half';
          cell.box.className = anyBlink ? 'led lit-blink' : anyOn ? 'led lit' : 'led';
          cell.lbl.className = anyBlink ? 'zone-lbl blink' : anyOn ? 'zone-lbl on' : 'zone-lbl';
        }
        const summary = leds
          .slice()
          .sort((a, b) => a.index - b.index)
          .map((l) => {
            const name = ZONE_LABELS[l.index] || '#' + l.index;
            return l.blink ? name + '*' : name;
          })
          .join(' · ');
        $('zoneSummary').textContent = summary;
      }

      function renderCloudStatus(cloud) {
        if (!cloud) return;
        $('serialLabel').textContent = cloud.serialNumber || '-';
        $('infoSerial').textContent = cloud.serialNumber || '-';
        $('infoQueue').textContent = String(cloud.queuedEventCount || 0);
        $('infoError').textContent = cloud.lastError || '-';
        $('toolLabel').textContent = cloud.toolLabel || (cloud.darkroomToolId ? 'Station #' + cloud.darkroomToolId : '');

        if (cloud.lastHeartbeatAtIso) {
          const dt = new Date(cloud.lastHeartbeatAtIso).toLocaleTimeString();
          const rtt = cloud.lastHeartbeatRttMs != null ? ' (' + cloud.lastHeartbeatRttMs + ' ms)' : '';
          $('infoHeartbeat').textContent = dt + rtt;
        } else {
          $('infoHeartbeat').textContent = 'never';
        }

        const dot = $('cloudDot');
        const badge = $('cloudBadge');
        if (!cloud.configured) {
          dot.className = 'dot warn';
          badge.textContent = 'NOT PAIRED';
        } else if (!cloud.enableCloudSync) {
          dot.className = 'dot warn';
          badge.textContent = 'SYNC OFF';
        } else if (cloud.connected) {
          dot.className = 'dot ok';
          badge.textContent = 'PAIRED';
        } else {
          dot.className = 'dot err';
          badge.textContent = 'OFFLINE';
        }

        // Toggle streamlined paired vs unpaired views
        $('unpairedView').style.display = cloud.configured ? 'none' : 'block';
        $('pairedView').style.display = cloud.configured ? 'block' : 'none';

        const errBanner = $('cloudErrorBanner');
        if (cloud.lastError) {
          errBanner.textContent = cloud.lastError;
          errBanner.style.display = 'block';
        } else {
          errBanner.textContent = '';
          errBanner.style.display = 'none';
        }

        const pairing = cloud.pairing || {};
        if (!cloud.configured && pairing.active && pairing.claimCode) {
          $('claimBox').style.display = 'block';
          $('claimCode').textContent = pairing.claimCode;
          $('claimLink').href = (cloud.serverUrl || 'https://neg.dev') + '/equip/darkrooms';
          claimExpiresIso = pairing.expiresAtIso;
          updateClaimCountdown();
          if (!claimTimer) {
            claimTimer = setInterval(updateClaimCountdown, 1000);
          }
        } else {
          $('claimBox').style.display = 'none';
          claimExpiresIso = null;
          if (claimTimer) {
            clearInterval(claimTimer);
            claimTimer = null;
          }
          if (pairing.error) {
            $('pairMsg').textContent = pairing.error;
            $('pairMsg').className = 'msg log-err';
          }
        }
      }

      function updateClaimCountdown() {
        if (!claimExpiresIso) return;
        const sec = Math.max(0, Math.round((Date.parse(claimExpiresIso) - Date.now()) / 1000));
        $('claimMeta').textContent = 'Expires in ' + Math.floor(sec / 60) + 'm ' + String(sec % 60).padStart(2, '0') + 's';
      }

      function renderDiagnostics(d) {
        if (!d) return;
        $('hostText').textContent = d.mdnsHost || d.hostname || '-';
        $('diagLocalUrl').textContent = d.localUrl || '-';
        $('diagFw').textContent = d.firmwareVersion || '-';
        $('diagCfgPath').textContent = d.configPath || '-';
        $('diagBaud').textContent = (d.baud || '-') + ' ' + (d.framing || '');
        $('diagCounts').textContent = (d.frameCount || 0) + ' / ' + (d.errorCount || 0);
        $('diagTemp').textContent = d.cpuTempC != null ? d.cpuTempC.toFixed(1) + ' °C' : 'n/a';
        $('diagMem').textContent = d.memFreeMb + ' MB free / ' + d.memTotalMb + ' MB';
        $('diagUptime').textContent = fmtUptime(d.uptimeSec);
        $('diagWifi').textContent = d.wifiRssiDbm != null ? d.wifiRssiDbm + ' dBm' : 'n/a';
        $('diagOverlay').textContent = d.overlayFs || 'unknown';
        const ports = d.ports || [];
        $('diagPorts').textContent = ports.length > 0
          ? ports.map((p) => p.label + '=' + p.device + '@' + p.actualBaud).join(', ')
          : (d.simulateOnly ? 'SIMULATOR ONLY' : 'none');

        const sDot = $('serialDot');
        const sBadge = $('serialBadge');
        if (d.simulateOnly) {
          sDot.className = 'dot warn';
          sBadge.textContent = 'SIMULATOR';
        } else if (ports.length > 0) {
          sDot.className = 'dot ok';
          sBadge.textContent = 'ACTIVE';
        } else {
          sDot.className = 'dot err';
          sBadge.textContent = 'NO SERIAL';
        }
      }

      function appendLog(containerId, elapsedMs, text, cls) {
        if (paused) return;
        const box = $(containerId);
        const line = document.createElement('div');
        line.className = 'log-line ' + (cls || '');
        const ts = document.createElement('span');
        ts.className = 'log-ts';
        ts.textContent = fmtClock(elapsedMs);
        line.appendChild(ts);
        line.appendChild(document.createTextNode(text));
        box.appendChild(line);
        while (box.children.length > 250) {
          box.removeChild(box.firstChild);
        }
        box.scrollTop = box.scrollHeight;
      }

      function appendExposure(rec) {
        if (paused || !rec) return;
        const tr = document.createElement('tr');
        const cells = [
          fmtClock(rec.endedAtMs),
          rec.status,
          fmtSlot(rec.burnSlot),
          rec.grade ?? '-',
          rec.plannedTimeSec != null ? rec.plannedTimeSec.toFixed(2) + 's' : '-',
          rec.actualElapsedSec != null ? rec.actualElapsedSec.toFixed(2) + 's' : '-',
          rec.densityRange ?? '-',
          rec.trigger || '-',
        ];
        cells.forEach((c) => {
          const td = document.createElement('td');
          td.textContent = String(c);
          tr.appendChild(td);
        });
        const body = $('expBody');
        body.insertBefore(tr, body.firstChild);
        while (body.children.length > 100) {
          body.removeChild(body.lastChild);
        }
      }

      async function loadInitialStatus() {
        const res = await fetch('/api/status');
        const data = await res.json();
        renderLiveState(data.liveState);
        renderCloudStatus(data.cloud);
        renderDiagnostics(data.diagnostics);
        $('serverUrlInput').value = data.cloud.serverUrl || 'https://neg.dev';
        $('syncToggle').checked = Boolean(data.cloud.enableCloudSync);
        (data.recentDialogs || []).forEach((d) => appendLog('tab-dialog', d.elapsedMs, d.summary, d.summary.startsWith('EXPOSURE COMPLETE') ? 'log-ok' : ''));
        (data.recentFrames || []).forEach((f) => appendLog('tab-raw', f.elapsedMs, '[' + f.label + '] ' + f.hex + ' |' + f.ascii + '|', f.errorCount > 0 ? 'log-err' : ''));
        (data.recentExposures || []).slice().reverse().forEach((e) => appendExposure(e));
      }

      async function postJson(url, body) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body || {}),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
        return data;
      }

      $('saveCfgBtn').addEventListener('click', async () => {
        const msg = $('cfgMsg');
        try {
          const data = await postJson('/api/config', {
            serverUrl: $('serverUrlInput').value.trim(),
            enableCloudSync: $('syncToggle').checked,
          });
          renderCloudStatus(data.cloud);
          msg.textContent = 'Settings saved.';
          msg.className = 'msg log-ok';
        } catch (err) {
          msg.textContent = err.message;
          msg.className = 'msg log-err';
        }
      });

      $('pairStartBtn').addEventListener('click', async () => {
        $('pairMsg').textContent = 'Requesting pairing code...';
        $('pairMsg').className = 'msg muted';
        try {
          const data = await postJson('/api/pair/start');
          renderCloudStatus(data.cloud);
          $('pairMsg').textContent = '';
        } catch (err) {
          $('pairMsg').textContent = err.message;
          $('pairMsg').className = 'msg log-err';
        }
      });
      $('pairCancelBtn').addEventListener('click', async () => {
        const data = await postJson('/api/pair/cancel');
        renderCloudStatus(data.cloud);
        $('pairMsg').textContent = '';
      });
      $('unlinkBtn').addEventListener('click', async () => {
        if (!confirm('Unpair this bridge from neg.dev?')) return;
        const data = await postJson('/api/pair/unlink');
        renderCloudStatus(data.cloud);
        $('pairMsg').textContent = 'Bridge unpaired.';
        $('pairMsg').className = 'msg log-warn';
      });
      $('hbBtn').addEventListener('click', async () => {
        $('cfgMsg').textContent = 'Sending heartbeat...';
        $('cfgMsg').className = 'msg muted';
        try {
          const data = await postJson('/api/heartbeat');
          renderCloudStatus(data.cloud);
          $('cfgMsg').textContent = data.cloud.connected ? 'Heartbeat OK.' : (data.cloud.lastError || 'Not connected.');
          $('cfgMsg').className = 'msg ' + (data.cloud.connected ? 'log-ok' : 'log-err');
        } catch (err) {
          $('cfgMsg').textContent = err.message;
          $('cfgMsg').className = 'msg log-err';
        }
      });

      document.querySelectorAll('[data-sim]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          try {
            await postJson('/api/simulate', { scenario: btn.dataset.sim });
            $('simMsg').textContent = 'Running "' + btn.dataset.sim + '"...';
          } catch (err) {
            $('simMsg').textContent = err.message;
          }
        });
      });

      function connectSse() {
        const es = new EventSource('/api/stream');
        es.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.type === 'dialog') {
              renderLiveState(msg.state);
              const cls = msg.summary && msg.summary.startsWith('EXPOSURE COMPLETE') ? 'log-ok' : (msg.summary && msg.summary.includes('PAUSED') ? 'log-warn' : '');
              appendLog('tab-dialog', msg.elapsedMs, msg.summary, cls);
            } else if (msg.type === 'state') {
              renderLiveState(msg.state);
            } else if (msg.type === 'raw_frame') {
              appendLog('tab-raw', msg.elapsedMs, '[' + msg.label + '] ' + msg.hex + ' |' + msg.ascii + '|', msg.errorCount > 0 ? 'log-err' : '');
            } else if (msg.type === 'exposure') {
              appendExposure(msg.record);
            } else if (msg.type === 'cloud_status') {
              renderCloudStatus(msg.cloud);
            } else if (msg.type === 'diagnostics') {
              renderDiagnostics(msg.diagnostics);
            }
          } catch {}
        };
      }

      loadInitialStatus().then(connectSse).catch((err) => {
        $('pairMsg').textContent = 'Failed to load status: ' + err.message;
        $('pairMsg').className = 'msg log-err';
      });
      setInterval(() => {
        fetch('/api/status').then((r) => r.json()).then((d) => renderDiagnostics(d.diagnostics)).catch(() => {});
      }, 5000);
    })();
  </script>
</body>
</html>
`;
}
