/*
 * KUMU HUB ― 改造エディタ（editor/scratch-gui）に同梱する拡張。SPIKE アプリのようにカテゴリを分ける
 *
 *   KUMU HUB（グレー）   id evprimehub      : 接続している・緊急停止・初期設定など（接続・切断は上の帯のボタン）
 *   サーボモーター（青） id evprime         : サーボ 1 台ずつ（1010 の「KUMU HUB サーボ」と同じ。id も同じ）
 *   サーボ走行（ピンク） id evprimedrive    : 2 台のサーボを左右ペアで動かす（1010 の「KUMU HUB 左右ペア」と同じ）
 *   DCモーター（ティール）id evprimedc     : DC1 番・DC2 番。左右ペアとブレーキあり（ファーム 0.20.0〜）
 *   画面・LED（紫）      id evprimedisplay  : 本体の画面（文字・グラフ・メーター・顔）と LED（ファーム 0.20.0〜）
 *   音（マゼンタ）       id evprimesound    : 本体のスピーカー。ビープ音・効果音・音量（ファーム 0.20.0〜）
 *   センサー（水色）     id evprimedistance : 距離・モーション・方位（AtomS3R）、カラーセンサー（1010 の XIAO 版ボード）
 *   ボタン（青紫）       id evprimebutton   : 本体の十字・中央ボタン。押された・離された・長押し（ファーム 0.20.0〜）
 *   ハブ通信（黄緑）     id evprimecomm     : ★仮（SPIKE の「ハブとハブの通信」と同じ 3 ブロック）
 *
 * モーター・移動・緊急停止・カラーセンサーは 1010_EV Prime（仮）/scratch/evprime-extension.js から移植。
 * サーボ用のファーム（firmware/evprime）で動く。AtomS3R 版ファームはサーボ命令を断る（0x84）ので、今は何も起きない。
 *
 * 1 つのファイルで Scratch.extensions.register を複数回呼ぶ（TurboWarp はサンドボックスなしなら複数登録できる）。
 * BLE の接続は全カテゴリで共有。並び順はエディタ側（make-toolbox-xml.js）で SPIKE の順にする。
 * 編集したら editor/scratch-gui/static/evprime/evprime-sensor.js にコピーする。
 * 普通の TurboWarp で使う 1 カテゴリ版は evprime-atoms3r-extension.js（こちらとは別）。
 *
 * 通信: Web Bluetooth。サービス UUID・フレーム形式は本流（firmware/evprime/README.md）と同じ。STATE TLV:
 *   サーボ [id][0x01][7][角度 i32 0.1°][速度% i8][flags][状態]
 *   カラー [id][0x10][7][色コード][反射光%][r][g][b][clear u16]
 *   距離   [102][0x11][3][mm u16 LE][flags bit0=物体あり]
 *   IMU    [103][0x12][10][pitch i16][roll i16][yaw i16]（0.1°, LE）[向き][シェイク回数][タップ回数][落下回数]
 *   方位   [104][0x13][3][heading u16 (0.1°, 0=北・時計回り)][flags bit0 値あり, bit1 調整済み, bit2 調整中]
 *   ジョイスティック [105][0x14][3][x i8][y i8][ボタン 0/1]（x・y は −100〜100、右・上が＋）
 * 距離の単位は SPIKE と同じ: cm / インチ / %（0〜200 cm を 0〜100 % とする）。物体が無いときは -1。
 * 本体の向き: 画面を上にして置いたとき、画面の上側の辺が「前」。ピッチは前側が上がると +、
 * ロールは右側が下がると +、ヨーは上から見て時計回りで +。
 */
(function (Scratch) {
  'use strict';

  if (!Scratch.extensions.unsandboxed) {
    throw new Error('KUMU HUB 拡張は「サンドボックスなしで実行」で読み込んでください（Web Bluetooth に必要）');
  }

  // ---- プロトコル定数（firmware/evprime/commands.h, ble_link.h と同じ）----
  const UUID = {
    service: '7a0e0001-6c2b-4b8e-9c1d-3d5e7f9a1b2c',
    cmd:     '7a0e0002-6c2b-4b8e-9c1d-3d5e7f9a1b2c',
    evt:     '7a0e0003-6c2b-4b8e-9c1d-3d5e7f9a1b2c',
    state:   '7a0e0004-6c2b-4b8e-9c1d-3d5e7f9a1b2c',
  };
  const OP = { PING: 0x01, GET_INFO: 0x02, KEEPALIVE: 0x03, STOP_ALL: 0x04, DEV_LIST: 0x05,
    GOTO_ANGLE: 0x10, ROTATE: 0x11, SET_TORQUE: 0x12, RUN: 0x13, STOP: 0x14, GOTO_ABS: 0x15, MULTI_GOTO: 0x18,
    SET_ACCEL: 0x20, SET_ZERO: 0x21, RESET_FAULT: 0x22, SET_ID: 0x23, READ_STATE: 0x30,
    RESET_YAW: 0x40, MAG_CAL: 0x41,
    SET_NAME: 0x42, GET_NAME: 0x43, PORT_LED: 0x44, COLOR_CAL: 0x45, COLOR_LEARN: 0x46, IR_SEND: 0x47, SCREEN: 0x48, DC: 0x49, SOUND: 0x4A, PORT_USE: 0x4B,   // COLOR_CAL: カラーセンサーの白を合わせる（0.14.0〜）   // PORT_LED: ポートのユニットの LED（0.9.0〜）   // ハブの名前（ファーム 0.7.1〜）
    NET_SET_ID: 0x52, NET_START: 0x53, NET_JOIN: 0x54, NET_LEAVE: 0x55, NET_SEND: 0x56,   // 通信ネット（ファーム 0.7.0〜）
    PROG_BEGIN: 0x60, PROG_DATA: 0x61, PROG_END: 0x62, PROG_RUN: 0x63, PROG_STOP: 0x64, PROG_INFO: 0x65 };   // ハブに書き込む（0.8.0〜）
  const ST = { ACCEPTED: 0x01, DONE: 0x02, STATE: 0x03 };
  // ポート A〜D をどの種類で使うか（ハブは自動で見分けない。ブロックが使った種類をハブに知らせる、ファーム 0.20.3〜）
  const USE = { KEY: 1, DIST: 2, COLOR: 3, JOY: 4, ENV: 5 };
  const STATE = { IDLE: 1, HOLD: 2, MOVING: 3, FAULT_STALL: 6, FAULT_COMM: 7, FAULT_TEMP: 8 };
  const FAULT_NAME = { 6: '挟み込み', 7: '通信不能', 8: '過熱' };
  const STOP_MODE = { hold: 0, brake: 1, coast: 2 };
  const ACCEL = { low: 4, mid: 10, high: 30, max: 0 };   // max = 0: 制限なし（0.20.6〜）   // 加速度レジスタ（100 step/s^2 単位）
  const DEV_TYPE_SERVO = 0x01;
  const DEV_TYPE_COLOR = 0x10;
  const DEV_TYPE_DISTANCE = 0x11;
  const DEV_TYPE_IMU = 0x12;
  const DEV_TYPE_COMPASS = 0x13;
  const DEV_TYPE_JOYSTICK = 0x14;
  const DEV_TYPE_NET = 0x15;
  const DEV_TYPE_PROG = 0x16;
  const DEV_TYPE_KEY = 0x17;
  const DEV_TYPE_ENV = 0x18;
  const DEV_TYPE_BUTTONS = 0x1A;   // 本体のボタン: [押しているボタン bit0 上 bit1 左 bit2 右 bit3 下 bit4 中央][押された回数 × 5]（0.20.0〜）
  const DEV_TYPE_NFC = 0x19;    // NFC: [かざしている][種類 'A'/'F'][かざした回数][ID の長さ][ID …]
  const NFC_HAT_MS = 150;    // 温湿度（Unit ENV）: [温度 i16 0.1℃][湿度 u16 0.1%][型]    // キースイッチ（Unit Key）: [押している][押した回数]
  const KEY_HAT_MS = 150;       // 「押されたとき」: 押した回数が変わってからこの時間は真（短い押しも拾う）   // 書き込んだプログラムが動いているか
  const JOY_TILT_PCT = 50;   // 「上に倒している」とみなす量（%）
  const COLOR_NAMES = ['なし', '黒', '白', '赤', '黄', '緑', '水色', '青', '紫', '青緑', '灰色', 'ピンク'];   // ファームの色コード 0〜11
  const DIRS8 = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  const DIRS8_JA = ['北', '北東', '東', '南東', '南', '南西', '西', '北西'];
  const PCT_FULL_CM = 200;   // SPIKE と同じ: 200 cm = 100 %
  const TILT_DEG = 15;       // これ以上傾いたら「傾いている」
  const GESTURE_HAT_MS = 150;   // ジェスチャーのハットが真になっている時間（エッジで 1 回発火）
  const GESTURE_BOOL_MS = 500;  // 「〜された」真偽ブロックが真になっている時間
  const ORIENT = { 1: 'up', 2: 'down', 3: 'front', 4: 'back', 5: 'left', 6: 'right' };
  const GESTURES = ['shake', 'tap', 'fall'];

  // ---- 機体固有の向き（1010 で実機確認した値）----
  const CW_SIGN = +1;            // 「時計回り」= サーボ角度が増える方向（2026-09-22 実機確認済み: +1）
  const LEFT_FWD_SIGN = -1;      // 移動: 左モーターの「前進」方向（左右対称に付けるので通常は逆）
  const RIGHT_FWD_SIGN = +1;

  const A = Scratch.ArgumentType;
  const runtime = Scratch.vm.runtime;
  const i8 = v => [v & 0xff];
  const i16 = v => [v & 0xff, (v >> 8) & 0xff];
  const i32 = v => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  // サーボ ID: STS3215 の通信では 0〜253 が使える（254 は全台あての一斉送信、255 は使えない）。0 は避けて 1〜253
  const SERVO_ID_MAX = 253;
  const toId = v => clamp(Math.round(Number(v) || 1), 1, SERVO_ID_MAX);
  const mod360 = a => ((a % 360) + 360) % 360;
  const fresh = (x, ms) => (x && Date.now() - x.at < ms) ? x : null;

  // =========================================================================
  // BLE リンク（全カテゴリで共有）
  // =========================================================================
  class Link {
    constructor() {
      this.device = null; this.cmd = null;
      this.seq = 0;
      this.pending = new Map();        // seq → {resolve, wait, t}
      this.servos = new Map();         // id → {angle, speedPct, flags, state, at}
      this.faultLatch = new Map();     // id → status（自発エラー通知を受けた）
      // ポートにつなぐセンサー。TLV の id = 0xA0 + ポート（0 = AtomS3R 本体、1〜4 = 拡張ボードの A〜D。古いファームの 102 / 105 などは本体）
      this.ports = [0, 1, 2, 3, 4].map(() => ({ color: null, dist: null, joy: null, key: null, env: null, nfc: null }));   // 0 = AtomS3R 本体、1〜4 = A〜D
      this.portUse = [0, 0, 0, 0, 0];  // ハブに知らせた使い方（USE.*）
      this.imu = null;                 // {pitch, roll, yaw, orient, at}
      this.compass = null;             // {heading, calibrated, calibrating, at}
      this.net = null;                 // {id, nets: Map(ハッシュ → {state, count, dup}), at}
      this.gestCount = null;           // 直前のカウンタ [shake, tap, fall]
      this.gestAt = { shake: 0, tap: 0, fall: 0 };
      this.kaTimer = null;
      this.info = null;
      this._writeChain = Promise.resolve();   // 書き込みの直列化（Web Bluetooth は同時書き込み不可）
    }
    get connected() { return !!(this.device && this.device.gatt.connected && this.cmd); }

    async connect() {
      if (!navigator.bluetooth) throw new Error('このブラウザは Web Bluetooth に対応していません（Chrome / Edge / TurboWarp デスクトップ）');
      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [UUID.service] }, { namePrefix: 'EV Prime' }, { namePrefix: 'KUMU' }], optionalServices: [UUID.service] });
      device.addEventListener('gattserverdisconnected', () => this._onDisconnected());
      const server = await device.gatt.connect();
      const svc = await server.getPrimaryService(UUID.service);
      this.cmd = await svc.getCharacteristic(UUID.cmd);
      const evt = await svc.getCharacteristic(UUID.evt);
      const state = await svc.getCharacteristic(UUID.state);
      // つなぎ直しで同じキャラクタリスティックが返ってきても、受信の処理を 2 重に付けない
      if (!this._evtH) { this._evtH = e => this._onEvt(e); this._stateH = e => this._onState(e); }
      for (const [c, h] of [[evt, this._evtH], [state, this._stateH]]) {
        if (c.removeEventListener) c.removeEventListener('characteristicvaluechanged', h);
        await c.startNotifications(); c.addEventListener('characteristicvaluechanged', h);
      }
      this.device = device;
      this.portUse = [0, 0, 0, 0, 0];
      this._startKeepalive();
      const info = await this.send(OP.GET_INFO);
      const p = info.payload;
      this.info = p.length >= 3 ? { fw: `${p[0]}.${p[1]}.${p[2]}` } : { fw: '?' };
      if (p.length >= 6) Object.assign(this.info, { servos: p[3], torquePct: p[4], speed100: p[5] * 10 });
      const nm = await this.send(OP.GET_NAME);
      this.info.name = nm.status === ST.ACCEPTED ? new TextDecoder().decode(nm.payload) : (device.name || '');
      return this.info;
    }
    disconnect() { if (this.device && this.device.gatt.connected) this.device.gatt.disconnect(); }
    _onDisconnected() {
      this._stopKeepalive();
      for (const pd of this.pending.values()) { clearTimeout(pd.t); pd.resolve({ status: 0, payload: new Uint8Array(0) }); }
      this.pending.clear();
      this.cmd = null; this.device = null;
      this.servos.clear(); this.faultLatch.clear(); for (const p of this.ports) { p.color = null; p.dist = null; p.joy = null; p.key = null; p.env = null; p.nfc = null; }
      this.imu = null; this.compass = null; this.gestCount = null; this.net = null; this.hubRunning = false;
      this.portUse = [0, 0, 0, 0, 0];
    }
    // ポート A〜D（1〜4）をこの種類で使う、とハブに知らせる（変わったときだけ）。ハブはそれから読み始めるので、最初の 1 回は値がないことがある
    use(p, kind) {
      if (!(p >= 1 && p <= 4) || !this.connected || this.portUse[p] === kind) return;
      this.portUse[p] = kind;
      this.send(OP.PORT_USE, [p, kind]).catch(() => { this.portUse[p] = 0; });
    }
    _startKeepalive() {
      this._stopKeepalive();
      this.kaTimer = setInterval(() => { if (this.connected) this.send(OP.KEEPALIVE, [], { needAck: false }).catch(() => {}); }, 200);
    }
    _stopKeepalive() { if (this.kaTimer) clearInterval(this.kaTimer); this.kaTimer = null; }

    // 送信。wait=true なら完了(0x02)/状態(0x03)/エラーまで待つ。エラーは reject せず status で返す
    async send(op, payload = [], { wait = false, needAck = true } = {}) {
      if (!this.connected) return { status: 0, payload: new Uint8Array(0) };
      const seq = needAck ? (this.seq = this.seq % 255 + 1) : 0;
      const bytes = new Uint8Array([seq, op, ...payload]);
      const p = needAck ? new Promise(resolve => {
        this.pending.set(seq, { resolve, wait, t: setTimeout(() => { if (this.pending.has(seq)) { this.pending.delete(seq); resolve({ status: 0, payload: new Uint8Array(0), timeout: true }); } }, wait ? 120000 : 3000) });
      }) : Promise.resolve({ status: 0 });
      const write = this._writeChain.then(() => this.cmd ? this.cmd.writeValueWithoutResponse(bytes) : Promise.reject(new Error('disconnected')));
      this._writeChain = write.catch(() => {});
      try { await write; }
      catch (e) { const pd = this.pending.get(seq); if (pd) { clearTimeout(pd.t); this.pending.delete(seq); } console.warn('[KUMU HUB] 送信失敗: ' + (e && e.message)); return { status: 0, payload: new Uint8Array(0), error: e }; }
      return p;
    }
    abortAll() {
      for (const pd of this.pending.values()) { clearTimeout(pd.t); pd.resolve({ status: 0, payload: new Uint8Array(0), aborted: true }); }
      this.pending.clear();
    }
    _onEvt(ev) {
      const d = new Uint8Array(ev.target.value.buffer);
      if (d.length < 2) return;
      const seq = d[0], status = d[1], payload = d.subarray(2);
      if ((status === 0x81 || status === 0x82 || status === 0x83) && payload.length >= 1) {
        this.faultLatch.set(payload[0], status);
        console.warn(`[KUMU HUB] サーボID ${payload[0]} 番が止まりました（${FAULT_NAME[status - 0x80 + 5]}）。挟み込みなら 3 秒で自動で戻り、次のブロックへ進みます（制限解除モードと過熱は、緑の旗を押し直すか「復帰する」ブロックで解除）`);
      }
      if (status === 0x85 && payload.length >= 1) console.warn(`[KUMU HUB] サーボID ${payload[0]} 番は緊急停止中のため動かせません。緑の旗を押し直すか「復帰する」ブロックで解除してください`);
      if (status === 0x86) console.warn('[KUMU HUB] 短時間に 5 回緊急停止したため安全ラッチがかかりました。ボードの電源を入れ直してください');
      if (status === 0x11 && payload.length >= 7) { if (this.onNet) this.onNet(payload); return; }   // 通信ネットで受け取った
      if (status === 0x04 && payload.length >= 1) console.log(`[KUMU HUB] サーボID ${payload[0]} 番が接続されました`);
      if (status === 0x05 && payload.length >= 1) { console.log(`[KUMU HUB] サーボID ${payload[0]} 番が外されました`); this.servos.delete(payload[0]); this.faultLatch.delete(payload[0]); }
      const pd = this.pending.get(seq);
      if (!pd) return;
      if (status === ST.ACCEPTED && pd.wait) return;      // 完了まで待つ
      clearTimeout(pd.t);
      this.pending.delete(seq);
      pd.resolve({ status, payload });
    }
    _onState(ev) {
      const d = new Uint8Array(ev.target.value.buffer);
      const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
      let i = 0;
      while (i + 3 <= d.length) {
        const id = d[i], type = d[i + 1], len = d[i + 2];
        if (i + 3 + len > d.length) break;
        const now = Date.now();
        const P = this.ports[(id >= 0xA0 && id <= 0xA4) ? id - 0xA0 : 0];
        if (type === DEV_TYPE_SERVO && len === 7) {
          const s = { angle: dv.getInt32(i + 3, true) / 10, speedPct: dv.getInt8(i + 7), flags: d[i + 8], state: d[i + 9], at: now };
          this.servos.set(id, s);
          if (s.state < STATE.FAULT_STALL) this.faultLatch.delete(id);
        } else if (type === DEV_TYPE_COLOR && len === 7) {
          P.color = { code: d[i + 3], reflect: d[i + 4], r: d[i + 5], g: d[i + 6], b: d[i + 7], clear: dv.getUint16(i + 8, true), at: now };
        } else if (type === DEV_TYPE_DISTANCE && len === 3) {
          P.dist = { mm: dv.getUint16(i + 3, true), valid: !!(d[i + 5] & 1), at: now };
        } else if (type === DEV_TYPE_IMU && len >= 10) {
          this.imu = {
            pitch: dv.getInt16(i + 3, true) / 10, roll: dv.getInt16(i + 5, true) / 10, yaw: dv.getInt16(i + 7, true) / 10,
            orient: ORIENT[d[i + 9]] || '', at: now,
          };
          const cnt = [d[i + 10], d[i + 11], d[i + 12]];
          if (this.gestCount) GESTURES.forEach((g, k) => { if (cnt[k] !== this.gestCount[k]) this.gestAt[g] = now; });
          this.gestCount = cnt;
        } else if (type === DEV_TYPE_COMPASS && len >= 3) {
          const f = d[i + 5];
          this.compass = { heading: dv.getUint16(i + 3, true) / 10, calibrated: !!(f & 2), calibrating: !!(f & 4), at: now };
        } else if (type === DEV_TYPE_JOYSTICK && len >= 3) {
          P.joy = { x: dv.getInt8(i + 3), y: dv.getInt8(i + 4), button: !!d[i + 5], at: now };
        } else if (type === DEV_TYPE_KEY && len >= 2) {
          const cnt = d[i + 4];
          const pressAt = P.key && P.key.count !== cnt ? now : (P.key ? P.key.pressAt : 0);
          P.key = { pressed: !!d[i + 3], count: cnt, pressAt, at: now };
        } else if (type === DEV_TYPE_ENV && len >= 4) {
          const pr = len >= 7 ? dv.getUint16(i + 8, true) / 10 : 0;   // 気圧（0 = 気圧センサーなし）
          P.env = { temp: dv.getInt16(i + 3, true) / 10, humidity: dv.getUint16(i + 5, true) / 10, model: d[i + 7], pressure: pr, at: now };
        } else if (type === DEV_TYPE_NFC && len >= 4) {
          const n = Math.min(d[i + 6], len - 4), cnt = d[i + 5];
          const id = [...d.subarray(i + 7, i + 7 + n)].map(b => b.toString(16).toUpperCase().padStart(2, '0')).join('');
          const touchAt = P.nfc && P.nfc.count !== cnt ? now : (P.nfc ? P.nfc.touchAt : 0);
          P.nfc = { card: !!d[i + 3], kind: String.fromCharCode(d[i + 4] || 45), count: cnt, id, touchAt, at: now };
        } else if (type === DEV_TYPE_BUTTONS && len >= 6) {
          const prev = this.buttons, down = d[i + 3];
          const downAt = prev ? prev.downAt.slice() : [0, 0, 0, 0, 0];
          const count = [...d.subarray(i + 4, i + 9)];
          for (let k = 0; k < 5; k++) {
            // 押し始め（短い押しで「押している」を見逃しても、回数が増えたら押されたとみなす）
            if ((down & (1 << k)) && !(prev && (prev.down & (1 << k)))) downAt[k] = now;
          }
          const tapAt = prev ? prev.tapAt.slice() : [0, 0, 0, 0, 0];
          if (prev) for (let k = 0; k < 5; k++) if (count[k] !== prev.count[k]) tapAt[k] = now;
          this.buttons = { down, count, downAt, tapAt, at: now };
        } else if (type === DEV_TYPE_PROG && len >= 1) {
          this.hubRunning = !!d[i + 3];
        } else if (type === DEV_TYPE_NET && len >= 2) {
          // [自分の ID u16][ネットごとに: ハッシュ u32, 状態(1 待ち / 2 接続中), 台数, flags(bit0 ID 重なり)]
          const nets = new Map();
          for (let k = i + 5; k + 7 <= i + 3 + len; k += 7)
            nets.set(dv.getUint32(k, true), { state: d[k + 4], count: d[k + 5], dup: !!(d[k + 6] & 1) });
          this.net = { id: dv.getUint16(i + 3, true), nets, at: now };
          if (this.onNetState) this.onNetState(this.net);
        }
        i += 3 + len;
      }
    }
    servo(id) { const s = this.servos.get(id); return (s && Date.now() - s.at < 2000) ? s : null; }   // 2 秒更新がなければ居ない扱い
    ids() { return [...this.servos.entries()].filter(([, s]) => Date.now() - s.at < 2000).map(([id]) => id).sort((a, b) => a - b); }
    isFault(id) {
      const s = this.servo(id);
      return !!(this.faultLatch.get(id) || (s && s.state >= STATE.FAULT_STALL));
    }
    faultReason(id) {
      const s = this.servo(id);
      const st = (s && s.state >= STATE.FAULT_STALL) ? s.state : null;
      const latched = this.faultLatch.get(id);
      return FAULT_NAME[st] || (latched ? FAULT_NAME[latched - 0x80 + 5] : '') || '';
    }
    distance(p = 0) { this.use(p, USE.DIST); return fresh(this.ports[p].dist, 1500); }   // 1.5 秒更新がなければ未接続扱い
    motion() { return fresh(this.imu, 1500); }
    heading() { return fresh(this.compass, 1500); }
    colorState(p = 0) { this.use(p, USE.COLOR); return fresh(this.ports[p].color, 1500); }
    joystick(p = 0) { this.use(p, USE.JOY); return fresh(this.ports[p].joy, 1500); }
    keyState(p = 0) { this.use(p, USE.KEY); return fresh(this.ports[p].key, 1500); }
    nfcState(p = 0) { return fresh(this.ports[p].nfc, 1500); }
    envState(p = 0) { this.use(p, USE.ENV); return fresh(this.ports[p].env, 2500); }   // 0.5 秒ごとに測る
  }
  const link = new Link();

  // 拡張側で持つモーター設定（ボードには置かない）
  const motor = {
    speed: {},      // id → % (既定 75)。マイナスは逆向き（SPIKE と同じ）
    power: {},      // id → 最後に指定したパワー
    stopMode: {},   // id → 'hold' | 'brake' | 'coast'
    relOffset: {},  // id → 相対位置 = 角度 + offset
  };
  // スピード: 大きさ 1〜100 と向き（マイナスなら逆回り。位置に行かせるときは大きさだけ使う）
  const speedRaw = id => clamp(Math.round(motor.speed[id] ?? 75), -100, 100);
  const speedOf  = id => Math.max(1, Math.abs(speedRaw(id)));
  const speedSign = id => (speedRaw(id) < 0 ? -1 : 1);
  const stopModeOf = id => STOP_MODE[motor.stopMode[id] || 'hold'];
  let runGen = 0;   // 停止ボタンで「秒」待ちを打ち切るための世代番号

  // サーボ ID のメニュー: つながっているサーボを先頭に、その後ろに 1〜253（STS3215 で使える ID）
  const idMenu = () => {
    const ids = link.ids();
    const rest = [];
    for (let v = 1; v <= SERVO_ID_MAX; v++) if (!ids.includes(v)) rest.push(v);
    return [...ids, ...rest].map(v => ({ text: String(v), value: String(v) }));
  };
  const ID_ARG = { type: A.NUMBER, menu: 'ID', defaultValue: '1' };
  const ID_MENU = { acceptReporters: true, items: 'idMenu' };
  const UNIT_MENU = { acceptReporters: false, items: [{ text: '回転', value: 'rotations' }, { text: '度', value: 'degrees' }, { text: '秒', value: 'seconds' }] };
  const STOPMODE_MENU = { acceptReporters: false, items: [{ text: 'ブレーキ', value: 'brake' }, { text: '惰性回転', value: 'coast' }, { text: '位置を維持', value: 'hold' }] };
  const ACCEL_MENU = { acceptReporters: false, items: [{ text: '低', value: 'low' }, { text: '中', value: 'mid' }, { text: '高', value: 'high' }, { text: '最大', value: 'max' }] };

  // ---- 共通動作 ----
  async function rotateBy(id, deg, pct) {
    await link.send(OP.ROTATE, [...i8(id), ...i32(Math.round(deg * 10)), ...i8(pct)], { wait: true });
  }
  async function runSeconds(ids, signedPcts, sec) {
    const gen = runGen;
    await Promise.all(ids.map((id, k) => link.send(OP.RUN, [...i8(id), ...i8(clamp(Math.round(signedPcts[k]), -100, 100))])));
    await sleep(Math.max(0, sec) * 1000);
    if (gen !== runGen) return;   // 停止ボタンで打ち切られた（STOP_ALL 済み）
    await Promise.all(ids.map(id => link.send(OP.STOP, [...i8(id), ...i8(stopModeOf(id))])));
  }
  // エディタで実行中か（緑の旗・「実行」で true、停止・ハブへの書き込みで false）。ハットはこの間だけ反応する
  let pcSession = false;
  // 緑の旗・「実行」: エディタで実行中にして、ハブも「実行中」の画面・LED にする。
  // （前は Scratch のスレッドが動き始めたとき＝PROJECT_RUN_START で送っていたが、出ないことがあり、
  //   ハブの画面・LED が変わらずサーボだけ動いていた。ブロックを押しただけのときは実行中にしない＝SPIKE と同じ）
  runtime.on('PROJECT_START', () => { pcSession = true; if (link.connected) { link.send(OP.SCREEN, [SCR.PC_RUN]); announcePortUse(); } });
  // 旗を押したとき: プロジェクトのブロックが A〜D をどの種類で使っているか、先にハブに知らせる（最初の値が空にならないように）
  function useKindOf(name) {
    if (/key|limit/i.test(name)) return USE.KEY;
    if (/joy/i.test(name)) return USE.JOY;
    if (/env/i.test(name)) return USE.ENV;
    if (/color|reflect|rawValue/i.test(name)) return USE.COLOR;
    if (/distance|detected|sensorConnected/i.test(name)) return USE.DIST;
    return 0;
  }
  function announcePortUse() {
    try {
      for (const t of runtime.targets) {
        const all = t.blocks && t.blocks._blocks; if (!all) continue;
        for (const id in all) {
          const b = all[id], m = /^evprimedistance_(.+)$/.exec(b.opcode || '');
          if (!m) continue;
          const kind = useKindOf(m[1]); if (!kind) continue;
          let v = b.fields && b.fields.PORT && b.fields.PORT.value;
          const inp = b.inputs && b.inputs.PORT;
          if (v === undefined && inp && all[inp.shadow || inp.block]) {
            const f = all[inp.shadow || inp.block].fields || {}; const k = Object.keys(f)[0]; if (k) v = f[k].value;
          }
          if (v !== undefined) link.use(portIndex(v), kind);
        }
      }
    } catch (e) { /* 調べられなくても、ブロックが読むときに知らせる */ }
  }
  function stopAll() {
    pcSession = false;
    runGen++;
    link.abortAll();
    if (link.connected) link.send(OP.PROG_STOP);   // 停止はいつでも、ハブに書き込んだプログラムも止める
    link.send(OP.STOP_ALL);
    if (link.connected) link.send(OP.SCREEN, [0]);   // 画面・LED をいつもの表示に（ハブは STOP_ALL で DC も止める）
    dc.speed = [75, 75]; dc.dir = [0, 0]; dc.pct = [0, 0]; dc.brake = 3;
    snd.volume = 100;   // ハブは STOP_ALL で音も止めて音量を戻す
    scrLast.clear();
  }
  runtime.on('PROJECT_STOP_ALL', stopAll);

  async function resetAllFaults() {
    for (const id of link.ids()) {
      if (link.isFault(id)) { link.faultLatch.delete(id); motor.power[id] = 0; await link.send(OP.RESET_FAULT, i8(id)); }
    }
  }
  // 緑の旗（スタート）を押し直したら緊急停止を解除する（脱力のまま IDLE に戻る。動き出しはしない）
  runtime.on('PROJECT_START', () => { resetAllFaults().catch(() => {}); });

  // ---- 仮のブロック（まだファームに無い）。実行しても何もしないで、最初の 1 回だけコンソールに出す ----
  const notYetWarned = new Set();
  function notYet(name) {
    if (notYetWarned.has(name)) return;
    notYetWarned.add(name);
    console.info(`[KUMU HUB] 「${name}」はまだ準備中です（何もしません）`);
  }
  const NOT_YET_LABEL = { blockType: Scratch.BlockType.LABEL, text: '※ 準備中（まだ動きません）' };

  // ---- センサーの商品ページ（スイッチサイエンス）----
  const SHOP = {
    distance: 'https://www.switch-science.com/products/7631',
    key:      'https://www.switch-science.com/products/8303',   // M5Stack メカニカルキーボタンユニット U144（SK6812 LED つき）
    limit:    'https://www.switch-science.com/products/8300',
    env:      'https://www.switch-science.com/products/7254',
    nfc:      'https://www.switch-science.com/products/11128',  // M5Stack NFC ユニバーサルユニット（ST25R3916、U216）   // M5Stack 温湿度気圧センサユニット Ver.3（ENV Ⅲ、SHT30 + QMP6988）   // M5Stack リミットスイッチユニット U145   // M5Stack 超音波測距ユニット I2C（RCWL-9620）U098-B1
    color:    'https://www.switch-science.com/products/5218',   // M5Stack カラーセンサユニット U009（TCS3472）
    joystick: 'https://www.switch-science.com/products/9922',   // M5Stack I2C ジョイスティックユニット（STM32G030）U024-V2
    atom:     'https://www.switch-science.com/products/9915',   // ATOMS3R（8MB PSRAM）
  };
  function openShop(url) { window.open(url, '_blank', 'noopener'); }

  // ---- 「にほんご」（ひらがな）モード ----
  // エディタの言語が ja-Hira のとき、ブロックの文字を漢字 → ひらがなに置き換える。
  // 言語を切り替えると VM が getInfo を呼び直すので、その場で切り替わる（メニューバーの「漢字／かな」）。
  function isKana() {
    try { return !!(Scratch.vm && Scratch.vm.getLocale && Scratch.vm.getLocale() === 'ja-Hira'); } catch (e) { return false; }
  }
  // 文字全体で決まるもの（1 文字だけのメニューなど）
  const KANA_EXACT = { '低': 'ひくい', '中': 'ふつう', '高': 'たかい', '音': 'おと', '度': 'ど', '小': 'しょう', '大': 'だい', '特大': 'とくだい' };
  // 単語の置き換え（長いものから先に当てる）
  const KANA_WORDS = {
    '準備中': 'じゅんびちゅう', '動': 'うご', '接続': 'せつぞく', '温湿度': 'おんしつど', '青緑': 'あおみどり', '灰色': 'はいいろ', '覚': 'おぼ', '力': 'ちから', '抜': 'ぬ', '今': 'いま', '合': 'あ', '紙': 'かみ', '気圧': 'きあつ', '温度': 'おんど', '湿度': 'しつど', '開始': 'かいし', '解除': 'かいじょ', '台数': 'だいすう', '全体': 'ぜんたい', '緊急停止': 'きんきゅうていし', '番': 'ばん',
    '停止理由': 'ていしりゆう', '復帰': 'ふっき', '初期設定': 'しょきせってい', '台': 'だい', '方向': 'ほうこう',
    '回転': 'かいてん', '惰性回転': 'だせいかいてん', '惰性': 'だせい', '回数': 'かいすう', '回': 'まわ',
    '行': 'い', '停止時': 'ていしじ', '停止': 'ていし', '速度': 'そくど', '加速度': 'かそくど',
    '相対位置': 'そうたいいち', '位置': 'いち', '維持': 'いじ', '設定': 'せってい', '時計回': 'とけいまわ', '反時計回': 'はんとけいまわ',
    '最短経路': 'さいたんけいろ', '走行': 'そうこう', '左右': 'さゆう', '左回転': 'ひだりかいてん', '右回転': 'みぎかいてん',
    '左側': 'ひだりがわ', '右側': 'みぎがわ', '左': 'ひだり', '右': 'みぎ', '上下': 'じょうげ', '上': 'うえ', '下': 'した',
    '前': 'まえ', '後': 'うし', '始': 'はじ', '向': 'む', '止': 'と', '正転': 'せいてん', '逆転': 'ぎゃくてん',
    '長押': 'ながお', '押': 'お', '離': 'はな', '通信': 'つうしん', '受': 'う', '取': 'と', '値': 'あたい', '送': 'おく',
    '画面': 'がめん', '表示': 'ひょうじ', '消': 'け', '明': 'あか', '矢印': 'やじるし', 'ビープ音': 'ビープおん',
    '音量': 'おんりょう', '音': 'おと', '鳴': 'な', '秒': 'びょう', '度': 'ど', '距離': 'きょり', '物体': 'ぶったい',
    '見': 'み', '色': 'いろ', '反射光': 'はんしゃこう', '倒': 'たお', '本体': 'ほんたい', '傾': 'かたむ', '角': 'かく',
    '方位': 'ほうい', '方角': 'ほうがく', '名前': 'なまえ', '調整済': 'ちょうせいず', '調整': 'ちょうせい', '落下': 'らっか',
    '近': 'ちか', '遠': 'とお', '赤': 'あか', '緑': 'みどり', '青': 'あお', '黄': 'き', '水色': 'みずいろ', '紫': 'むらさき',
    '白': 'しろ', '黒': 'くろ', '北東': 'ほくとう', '南東': 'なんとう', '南西': 'なんせい', '北西': 'ほくせい',
    '北': 'きた', '東': 'ひがし', '南': 'みなみ', '西': 'にし',
    '効果': 'こうか', '決定': 'けってい', '起動': 'きどう', '注意': 'ちゅうい',
    '背景': 'はいけい', '文字': 'もじ', '行目': 'ぎょうめ', '全部': 'ぜんぶ', '大': 'おお', '中央': 'ちゅうおう', '範囲': 'はんい',
    '足': 'た', '真': 'ま', '中': 'なか', '顔': 'かお', '目': 'め', '光': 'ひか', '方': 'かた',
  };
  const KANA_RE = new RegExp(Object.keys(KANA_WORDS).sort((a, b) => b.length - a.length).join('|'), 'g');
  function toKana(s) {
    if (typeof s !== 'string') return s;
    if (KANA_EXACT[s]) return KANA_EXACT[s];
    return s.replace(KANA_RE, w => KANA_WORDS[w]);
  }
  // 報告ブロックの値（色の名前・方角の名前）もモードに合わせる
  function say(s) { return isKana() ? toKana(s) : s; }
  function kanaInfo(info) {
    const conv = o => ({ ...o, ...(o.text !== undefined ? { text: toKana(o.text) } : {}) });
    const out = { ...info, name: toKana(info.name), blocks: (info.blocks || []).map(b => (b && typeof b === 'object' ? conv(b) : b)) };
    if (info.menus) {
      out.menus = {};
      for (const [k, m] of Object.entries(info.menus)) {
        if (!m || !Array.isArray(m.items)) { out.menus[k] = m; continue; }
        out.menus[k] = { ...m, items: m.items.map(it => {
          if (typeof it === 'string') { const t = toKana(it); return t === it ? it : { text: t, value: it }; }
          return conv(it);
        }) };
      }
    }
    return out;
  }
  function register(ext) {
    const getInfo = ext.getInfo.bind(ext);
    // エディタ側の「〜とき」（ハット）は、エディタで実行している間（緑の旗・「実行」から停止まで）だけ反応させる。
    // ハブで書き込んだプログラムが動いている間や、ハブのメニューをボタンで操作しているときに、
    // エディタのプログラムまで動いてしまうのを防ぐ（2026-12-04 iPad で確認した不具合）
    for (const b of getInfo().blocks) {
      if (!b || b.blockType !== Scratch.BlockType.HAT || typeof ext[b.opcode] !== 'function') continue;
      const f = ext[b.opcode].bind(ext);
      ext[b.opcode] = args => ((link.hubRunning || !pcSession) ? false : f(args));
    }
    ext.getInfo = () => (isKana() ? kanaInfo(getInfo()) : getInfo());
    Scratch.extensions.register(ext);
  }
  // 緊急停止のブロックだけ赤くする（TurboWarp はブロックごとの color1〜3 に対応）
  const RED = { color1: '#E53935', color2: '#C62828', color3: '#B71C1C' };

  // =========================================================================
  // 「KUMU HUB」（グレー）― 接続・緊急停止・初期設定など、ほかのカテゴリに入らないもの
  // =========================================================================
  class EVPrimeHub {
    getInfo() {
      return {
        id: 'evprimehub',
        name: 'KUMU HUB',
        color1: '#5A6378', color2: '#4D5568', color3: '#3F4657',
        blocks: [
          { opcode: 'isConnected', blockType: Scratch.BlockType.BOOLEAN, text: '接続している' },
          { opcode: 'setHubName', blockType: Scratch.BlockType.COMMAND, text: 'ハブの名前を [NAME] にする',
            arguments: { NAME: { type: A.STRING, defaultValue: 'ロボ1' } } },
          { opcode: 'hubName', blockType: Scratch.BlockType.REPORTER, text: 'ハブの名前' },
          { blockType: Scratch.BlockType.LABEL, text: '緊急停止' },
          { opcode: 'whenFault', ...RED, blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: 'サーボID [ID] 番が緊急停止したとき', arguments: { ID: ID_ARG } },
          { opcode: 'isFault', ...RED, blockType: Scratch.BlockType.BOOLEAN, text: 'サーボID [ID] 番が緊急停止した', arguments: { ID: ID_ARG } },
          { opcode: 'faultReason', ...RED, blockType: Scratch.BlockType.REPORTER, text: 'サーボID [ID] 番の停止理由', arguments: { ID: ID_ARG } },
          { opcode: 'anyFault', ...RED, blockType: Scratch.BlockType.BOOLEAN, text: 'どれかのサーボが緊急停止した' },
          { opcode: 'resetFault', ...RED, blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番を復帰する', arguments: { ID: ID_ARG } },
          { opcode: 'resetAll', ...RED, blockType: Scratch.BlockType.COMMAND, text: 'すべてのサーボを復帰する' },
          { blockType: Scratch.BlockType.LABEL, text: '初期設定' },
          { opcode: 'setId', blockType: Scratch.BlockType.COMMAND, text: '接続されているサーボの ID を [NEWID] にする（1 台だけつなぐ）',
            arguments: { NEWID: { type: A.NUMBER, defaultValue: 2 } } },
          { opcode: 'connectedIds', blockType: Scratch.BlockType.REPORTER, text: '接続されているサーボの ID' },
          // 0 点合わせ: ハブの画面でやる（12/04 ユーザー）。保存したプロジェクトのため残すが、パレットには出さない
          { opcode: 'setZeroHere', hideFromPalette: true, blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番の今の向きを 0 度として覚える', arguments: { ID: ID_ARG } },
          // 力を抜く: プログラムを止めると全部脱力になるので要らない（12/04 ユーザー「邪魔」）。保存したプロジェクトのため隠して残す
          { opcode: 'relaxServo', hideFromPalette: true, blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番の力を抜く（手で回せる）', arguments: { ID: ID_ARG } },
        ],
        menus: { ID: ID_MENU },
      };
    }
    idMenu() { return idMenu(); }

    async connect() {
      try {
        const info = await link.connect();
        const extra = info.servos !== undefined ? ` / サーボ ${info.servos} 台 / トルク上限 ${info.torquePct}% / 速度100%=${info.speed100} step/s` : '';
        console.log(`[KUMU HUB] 接続: FW ${info.fw}${extra}`);
      } catch (e) {
        if (e && e.name !== 'NotFoundError') console.warn('[KUMU HUB] 接続できませんでした: ' + e.message);
      }
    }
    disconnect() { link.disconnect(); }
    isConnected() { return link.connected; }
    // ハブの名前 = 接続のときの一覧（Bluetooth）に出る名前。ハブに保存。日本語で 8 文字（24 バイト）まで
    async setHubName(args) {
      const enc = new TextEncoder();
      let bytes = [];
      for (const ch of String(args.NAME).trim()) { const b = [...enc.encode(ch)]; if (bytes.length + b.length > 24) break; bytes = bytes.concat(b); }
      if (!bytes.length) return;
      const r = await link.send(OP.SET_NAME, bytes);
      if (r.status === ST.ACCEPTED) { if (link.info) link.info.name = new TextDecoder().decode(new Uint8Array(bytes)); }
      else if (r.status === 0x84) console.warn('[KUMU HUB] このハブのファームは名前の変更に対応していません（0.7.1 以上が必要）');
    }
    hubName() { return link.connected && link.info ? (link.info.name || '') : ''; }

    whenFault(args) { return link.isFault(toId(args.ID)); }
    isFault(args) { return link.isFault(toId(args.ID)); }
    faultReason(args) { return link.faultReason(toId(args.ID)); }
    anyFault() { return link.ids().some(id => link.isFault(id)); }
    resetFault(args) { const id = toId(args.ID); link.faultLatch.delete(id); motor.power[id] = 0; return link.send(OP.RESET_FAULT, i8(id)); }
    resetAll() { return resetAllFaults(); }

    async setId(args) {
      const newId = toId(args.NEWID);
      const r = await link.send(OP.SET_ID, i8(newId), { wait: true });
      if (r.status === ST.DONE) { console.log(`[KUMU HUB] サーボの ID を ${newId} にしました`); link.servos.clear(); }
      else console.warn('[KUMU HUB] ID 変更に失敗（サーボが 1 台だけ接続されているか確認）');
    }
    connectedIds() { return link.ids().join(','); }
    async setZeroHere(args) {
      const id = toId(args.ID);
      const r = await link.send(OP.SET_ZERO, i8(id), { wait: true });
      if (r.status === ST.DONE) console.log(`[KUMU HUB] サーボ ${id} 番の今の向きを 0 度にしました（サーボに保存）`);
      else if (r.status === ST.ACCEPTED) console.log(`[KUMU HUB] サーボ ${id} 番の今の向きを 0 度にしました（ハブが覚える。電源を切ると消える）`);
      else console.warn(`[KUMU HUB] サーボ ${id} 番の 0 度を覚えられませんでした`);
    }
    relaxServo(args) { return link.send(OP.SET_TORQUE, [...i8(toId(args.ID)), 0]); }
  }

  // =========================================================================
  // 「サーボモーター」（青）― サーボ 1 台ずつ（id は 1010 と同じ 'evprime'）
  // =========================================================================
  class EVPrimeMotor {
    getInfo() {
      return {
        id: 'evprime',
        name: 'サーボモーター',
        color1: '#0090F5', color2: '#0081DD', color3: '#0073C4',
        blocks: [
          { opcode: 'runFor', blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番を [DIR] の方向に [VALUE] [UNIT] 回す',
            arguments: { ID: ID_ARG, DIR: { type: A.STRING, menu: 'DIR', defaultValue: 'cw' },
                         VALUE: { type: A.NUMBER, defaultValue: 1 }, UNIT: { type: A.STRING, menu: 'UNIT', defaultValue: 'rotations' } } },
          { opcode: 'goToPosition', blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番を [PATH] 位置 [POS] に行かせる',
            arguments: { ID: ID_ARG, PATH: { type: A.STRING, menu: 'PATH', defaultValue: 'shortest' }, POS: { type: A.NUMBER, defaultValue: 0 } } },
          { opcode: 'startRun', blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番を [DIR] 方向に回す',
            arguments: { ID: ID_ARG, DIR: { type: A.STRING, menu: 'DIR', defaultValue: 'cw' } } },
          { opcode: 'stopMotor', blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番を停止する', arguments: { ID: ID_ARG } },
          '---',
          { opcode: 'setSpeed', blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番のスピードを [SPEED] % にする',
            arguments: { ID: ID_ARG, SPEED: { type: A.NUMBER, defaultValue: 75 } } },
          '---',
          { opcode: 'position', blockType: Scratch.BlockType.REPORTER, text: 'サーボID [ID] 番の位置', arguments: { ID: ID_ARG } },
          { opcode: 'speed', blockType: Scratch.BlockType.REPORTER, text: 'サーボID [ID] 番のスピード', arguments: { ID: ID_ARG } },
          '---',
          { opcode: 'goToRelative', blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番を 速度 [SPEED] % で相対位置 [POS] に行かせる',
            arguments: { ID: ID_ARG, SPEED: { type: A.NUMBER, defaultValue: 100 }, POS: { type: A.NUMBER, defaultValue: 0 } } },
          { opcode: 'setRelative', blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番の相対位置を [POS] に設定',
            arguments: { ID: ID_ARG, POS: { type: A.NUMBER, defaultValue: 0 } } },
          { opcode: 'relative', blockType: Scratch.BlockType.REPORTER, text: 'サーボID [ID] 番の相対位置', arguments: { ID: ID_ARG } },
          { opcode: 'startPower', blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番を [POWER] のパワーで回す',
            arguments: { ID: ID_ARG, POWER: { type: A.NUMBER, defaultValue: 100 } } },
          { opcode: 'power', blockType: Scratch.BlockType.REPORTER, text: 'サーボID [ID] 番のパワー', arguments: { ID: ID_ARG } },
          { opcode: 'setStopMode', blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番を停止時 [MODE] にする',
            arguments: { ID: ID_ARG, MODE: { type: A.STRING, menu: 'STOPMODE', defaultValue: 'brake' } } },
          { opcode: 'setAccel', blockType: Scratch.BlockType.COMMAND, text: 'サーボID [ID] 番の加速度を [ACC] に設定',
            arguments: { ID: ID_ARG, ACC: { type: A.STRING, menu: 'ACCEL', defaultValue: 'mid' } } },
        ],
        menus: {
          ID: ID_MENU,
          DIR: { acceptReporters: false, items: [{ text: '時計回り', value: 'cw' }, { text: '反時計回り', value: 'ccw' }] },
          UNIT: UNIT_MENU,
          PATH: { acceptReporters: false, items: [{ text: '最短経路で', value: 'shortest' }, { text: '時計回りで', value: 'cw' }, { text: '反時計回りで', value: 'ccw' }] },
          STOPMODE: STOPMODE_MENU,
          ACCEL: ACCEL_MENU,
        },
      };
    }
    idMenu() { return idMenu(); }

    async runFor(args) {
      const id = toId(args.ID), pct = speedOf(id);
      const sign = (args.DIR === 'ccw' ? -1 : 1) * CW_SIGN * speedSign(id);
      const v = Number(args.VALUE) || 0;
      if (args.UNIT === 'seconds') return runSeconds([id], [sign * pct], v);
      await rotateBy(id, sign * (args.UNIT === 'rotations' ? v * 360 : v), pct);
    }
    async goToPosition(args) {
      const id = toId(args.ID), pct = speedOf(id);
      const target = mod360(Math.round(Number(args.POS) || 0));
      if (args.PATH === 'shortest') {
        await link.send(OP.GOTO_ANGLE, [...i8(id), ...i16(target * 10), ...i8(pct)], { wait: true });
        return;
      }
      const s = link.servo(id);
      const cur = s ? mod360(s.angle * CW_SIGN) : 0;      // 時計回り基準の現在角
      const cw = (target - cur + 360) % 360;              // 時計回りに進む量
      const delta = args.PATH === 'cw' ? cw : -((360 - cw) % 360);
      if (Math.abs(delta) < 0.5) return;
      await rotateBy(id, delta * CW_SIGN, pct);
    }
    startRun(args) {
      const id = toId(args.ID), pct = speedOf(id);
      const sign = (args.DIR === 'ccw' ? -1 : 1) * CW_SIGN * speedSign(id);
      motor.power[id] = sign * pct * CW_SIGN;
      return link.send(OP.RUN, [...i8(id), ...i8(sign * pct)]);
    }
    stopMotor(args) { const id = toId(args.ID); motor.power[id] = 0; return link.send(OP.STOP, [...i8(id), ...i8(stopModeOf(id))]); }
    setSpeed(args) { motor.speed[toId(args.ID)] = clamp(Number(args.SPEED) || 0, -100, 100); }
    position(args) { const s = link.servo(toId(args.ID)); return s ? Math.round(mod360(s.angle * CW_SIGN)) : 0; }
    speed(args) { const s = link.servo(toId(args.ID)); return s ? s.speedPct * CW_SIGN : 0; }

    _rel(id) { const s = link.servo(id); return s ? s.angle * CW_SIGN + (motor.relOffset[id] || 0) : 0; }
    async goToRelative(args) {
      const id = toId(args.ID), pct = clamp(Math.abs(Math.round(Number(args.SPEED) || 0)), 1, 100);
      const targetAngle = ((Number(args.POS) || 0) - (motor.relOffset[id] || 0)) * CW_SIGN;   // ボードの通し角度へ
      await link.send(OP.GOTO_ABS, [...i8(id), ...i32(Math.round(targetAngle * 10)), ...i8(pct)], { wait: true });
    }
    setRelative(args) {
      const id = toId(args.ID); const s = link.servo(id);
      motor.relOffset[id] = (Number(args.POS) || 0) - (s ? s.angle * CW_SIGN : 0);
    }
    relative(args) { return Math.round(this._rel(toId(args.ID))); }
    startPower(args) {
      const id = toId(args.ID);
      const pw = clamp(Math.round(Number(args.POWER) || 0), -100, 100);
      motor.power[id] = pw;
      if (pw === 0) return link.send(OP.STOP, [...i8(id), ...i8(stopModeOf(id))]);
      return link.send(OP.RUN, [...i8(id), ...i8(pw * CW_SIGN)]);
    }
    power(args) { return motor.power[toId(args.ID)] || 0; }
    setStopMode(args) { motor.stopMode[toId(args.ID)] = String(args.MODE); }
    setAccel(args) { return link.send(OP.SET_ACCEL, [...i8(toId(args.ID)), ...i8(ACCEL[args.ACC] ?? ACCEL.mid)]); }
  }

  // =========================================================================
  // 「サーボ走行」（ピンク）― 2 台のサーボを左右ペアで（id は 1010 と同じ 'evprimedrive'）
  // =========================================================================
  const drive = { left: 1, right: 2, speed: 50, stopMode: 'brake' };

  class EVPrimeDrive {
    getInfo() {
      return {
        id: 'evprimedrive',
        name: 'サーボ走行',
        color1: '#FF4FA8', color2: '#E33F93', color3: '#C7337F',
        blocks: [
          { opcode: 'setPair', blockType: Scratch.BlockType.COMMAND, text: '左右ペアを 左 サーボID [L] 番 右 サーボID [R] 番 にする',
            arguments: { L: { type: A.NUMBER, menu: 'ID', defaultValue: '1' }, R: { type: A.NUMBER, menu: 'ID', defaultValue: '2' } } },
          { opcode: 'setDriveSpeed', blockType: Scratch.BlockType.COMMAND, text: '左右ペアのスピードを [SPEED] % にする',
            arguments: { SPEED: { type: A.NUMBER, defaultValue: 50 } } },
          '---',
          { opcode: 'moveFor', blockType: Scratch.BlockType.COMMAND, text: '左右ペアを [MDIR] に [VALUE] [UNIT] 動かす',
            arguments: { MDIR: { type: A.STRING, menu: 'MDIR', defaultValue: 'fwd' }, VALUE: { type: A.NUMBER, defaultValue: 10 },
                         UNIT: { type: A.STRING, menu: 'UNIT', defaultValue: 'rotations' } } },
          { opcode: 'startMove', blockType: Scratch.BlockType.COMMAND, text: '左右ペアを [MDIR] に動かし始める',
            arguments: { MDIR: { type: A.STRING, menu: 'MDIR', defaultValue: 'fwd' } } },
          { opcode: 'steerFor', blockType: Scratch.BlockType.COMMAND, text: '左右ペアを 右 [STEER] の向きに [VALUE] [UNIT] 動かす',
            arguments: { STEER: { type: A.NUMBER, defaultValue: 30 }, VALUE: { type: A.NUMBER, defaultValue: 10 },
                         UNIT: { type: A.STRING, menu: 'UNIT', defaultValue: 'rotations' } } },
          { opcode: 'startSteer', blockType: Scratch.BlockType.COMMAND, text: '左右ペアを 右 [STEER] の向きに動かし始める',
            arguments: { STEER: { type: A.NUMBER, defaultValue: 30 } } },
          { opcode: 'stopMove', blockType: Scratch.BlockType.COMMAND, text: '左右ペアを止める' },
          '---',
          { opcode: 'startTank', blockType: Scratch.BlockType.COMMAND, text: '左右ペアを 左 [L] 右 [R] % のスピードで動かし始める',
            arguments: { L: { type: A.NUMBER, defaultValue: 50 }, R: { type: A.NUMBER, defaultValue: 50 } } },
          { opcode: 'setDriveStopMode', blockType: Scratch.BlockType.COMMAND, text: '左右ペアを停止時 [MODE] にする',
            arguments: { MODE: { type: A.STRING, menu: 'STOPMODE', defaultValue: 'brake' } } },
          { opcode: 'setDriveAccel', blockType: Scratch.BlockType.COMMAND, text: '左右ペアの加速度を [ACC] に設定',
            arguments: { ACC: { type: A.STRING, menu: 'ACCEL', defaultValue: 'mid' } } },
        ],
        menus: {
          ID: ID_MENU,
          UNIT: UNIT_MENU,
          MDIR: { acceptReporters: false, items: [{ text: '前', value: 'fwd' }, { text: '後ろ', value: 'back' }, { text: '左回転', value: 'left' }, { text: '右回転', value: 'right' }] },
          STOPMODE: STOPMODE_MENU,
          ACCEL: ACCEL_MENU,
        },
      };
    }
    idMenu() { return idMenu(); }

    setPair(args) { drive.left = toId(args.L); drive.right = toId(args.R); }
    setDriveSpeed(args) { drive.speed = clamp(Number(args.SPEED) || 0, -100, 100); }   // マイナスは逆向き
    _ids() { return [drive.left, drive.right]; }
    // steering -100〜100 → 左右の符号付き速度%（SPIKE と同じ考え方）
    _steerSpeeds(steer, speed) {
      steer = clamp(Number(steer) || 0, -100, 100);
      let l = speed, r = speed;
      if (steer >= 0) r = speed * (100 - 2 * steer) / 100; else l = speed * (100 + 2 * steer) / 100;
      return [l * LEFT_FWD_SIGN, r * RIGHT_FWD_SIGN];
    }
    _dirSpeeds(mdir) {
      const v = drive.speed;
      switch (mdir) {
        case 'back':  return [-v * LEFT_FWD_SIGN, -v * RIGHT_FWD_SIGN];
        case 'left':  return [-v * LEFT_FWD_SIGN,  v * RIGHT_FWD_SIGN];
        case 'right': return [ v * LEFT_FWD_SIGN, -v * RIGHT_FWD_SIGN];
        default:      return [ v * LEFT_FWD_SIGN,  v * RIGHT_FWD_SIGN];
      }
    }
    async _driveFor(speeds, value, unit) {
      const ids = this._ids();
      const v = Number(value) || 0;
      if (unit === 'seconds') return runSeconds(ids, speeds, v);
      const deg = unit === 'rotations' ? v * 360 : v;
      const vmax = Math.max(Math.abs(speeds[0]), Math.abs(speeds[1]));
      if (vmax < 1) return;
      // 速い側が deg 回る間に、遅い側は速度比の分だけ回る → 同時に到着する
      const tasks = [];
      speeds.forEach((sp, k) => {
        const pct = Math.round(Math.abs(sp));
        if (pct < 1) return;
        const d = Math.sign(sp) * deg * Math.abs(sp) / vmax;
        tasks.push(rotateBy(ids[k], d, pct));
      });
      await Promise.all(tasks);
    }
    _driveStart(speeds) {
      const ids = this._ids();
      return Promise.all(speeds.map((sp, k) => Math.abs(sp) < 1
        ? link.send(OP.STOP, [...i8(ids[k]), ...i8(STOP_MODE[drive.stopMode])])
        : link.send(OP.RUN, [...i8(ids[k]), ...i8(clamp(Math.round(sp), -100, 100))])));
    }
    moveFor(args)    { return this._driveFor(this._dirSpeeds(args.MDIR), args.VALUE, args.UNIT); }
    startMove(args)  { return this._driveStart(this._dirSpeeds(args.MDIR)); }
    steerFor(args)   { return this._driveFor(this._steerSpeeds(args.STEER, drive.speed), args.VALUE, args.UNIT); }
    startSteer(args) { return this._driveStart(this._steerSpeeds(args.STEER, drive.speed)); }
    stopMove()       { return Promise.all(this._ids().map(id => link.send(OP.STOP, [...i8(id), ...i8(STOP_MODE[drive.stopMode])]))); }
    startTank(args)  {
      const l = clamp(Number(args.L) || 0, -100, 100), r = clamp(Number(args.R) || 0, -100, 100);
      return this._driveStart([l * LEFT_FWD_SIGN, r * RIGHT_FWD_SIGN]);
    }
    setDriveStopMode(args) { drive.stopMode = String(args.MODE); for (const id of this._ids()) motor.stopMode[id] = drive.stopMode; }
    setDriveAccel(args) { const acc = ACCEL[args.ACC] ?? ACCEL.mid; return Promise.all(this._ids().map(id => link.send(OP.SET_ACCEL, [...i8(id), ...i8(acc)]))); }
  }

  // =========================================================================
  // 「DCモーター」（ティール）― 仮。DC1 番・DC2 番の 2 台（最初から 2 台なのでペア設定は無い）
  // =========================================================================
  const DC_PORT_ARG = { type: A.STRING, menu: 'PORT', defaultValue: '1' };
  const DC_STOP_ARG = { type: A.STRING, menu: 'STOP', defaultValue: 'brake' };
  // パソコンで動かすときの DC の様子（止めるボタンで戻す）
  const dc = { speed: [75, 75], dir: [0, 0], pct: [0, 0], brake: 3 };
  const dcMask = p => { const n = Math.round(Scratch.Cast.toNumber(p)); return n === 2 ? 2 : n === 1 ? 1 : 3; };
  class EVPrimeDC {
    getInfo() {
      return {
        id: 'evprimedc',
        name: 'DCモーター',
        color1: '#00A99D', color2: '#00968B', color3: '#007F76',
        blocks: [
          { opcode: 'runFor', blockType: Scratch.BlockType.COMMAND, text: 'DC [PORT] 番を [DIR] に [SEC] 秒動かす',
            arguments: { PORT: DC_PORT_ARG, DIR: { type: A.STRING, menu: 'DIR', defaultValue: 'fwd' }, SEC: { type: A.NUMBER, defaultValue: 1 } } },
          { opcode: 'start', blockType: Scratch.BlockType.COMMAND, text: 'DC [PORT] 番を [DIR] に動かす',
            arguments: { PORT: DC_PORT_ARG, DIR: { type: A.STRING, menu: 'DIR', defaultValue: 'fwd' } } },
          { opcode: 'stop', blockType: Scratch.BlockType.COMMAND, text: 'DC [PORT] 番を [MODE] で止める',
            arguments: { PORT: DC_PORT_ARG, MODE: DC_STOP_ARG } },
          { opcode: 'setPower', blockType: Scratch.BlockType.COMMAND, text: 'DC [PORT] 番のスピードを [N] % にする',
            arguments: { PORT: DC_PORT_ARG, N: { type: A.NUMBER, defaultValue: 75 } } },
          { opcode: 'power', blockType: Scratch.BlockType.REPORTER, text: 'DC [PORT] 番のスピード', arguments: { PORT: DC_PORT_ARG } },
          { blockType: Scratch.BlockType.LABEL, text: '左右ペア（DC1 番・DC2 番）' },
          { opcode: 'startPair', blockType: Scratch.BlockType.COMMAND, text: 'DC1 番を [L] % DC2 番を [R] % のスピードで動かす',
            arguments: { L: { type: A.NUMBER, defaultValue: 50 }, R: { type: A.NUMBER, defaultValue: 50 } } },
          { opcode: 'runPairFor', blockType: Scratch.BlockType.COMMAND, text: 'DC1 番を [L] % DC2 番を [R] % のスピードで [SEC] 秒動かす',
            arguments: { L: { type: A.NUMBER, defaultValue: 50 }, R: { type: A.NUMBER, defaultValue: 50 }, SEC: { type: A.NUMBER, defaultValue: 1 } } },
          { opcode: 'stopPair', blockType: Scratch.BlockType.COMMAND, text: 'DC1 番と DC2 番を [MODE] で止める', arguments: { MODE: DC_STOP_ARG } },
        ],
        menus: {
          PORT: { acceptReporters: true, items: ['1', '2'] },
          DIR: { acceptReporters: false, items: [{ text: '正転', value: 'fwd' }, { text: '逆転', value: 'rev' }] },
          STOP: { acceptReporters: false, items: [{ text: 'ブレーキ', value: 'brake' }, { text: '惰性', value: 'coast' }] },
        },
      };
    }
    // ハブの命令 DC [どれ bit0 DC1 bit1 DC2][DC1 %][DC2 %][ブレーキ bit0 DC1 bit1 DC2]（ファーム 0.20.0〜）
    // スピードの設定と向きはここで覚える（ハブに書き込んだときはハブが覚える）
    async _out(mask) {
      const r = await link.send(OP.DC, [mask, dc.pct[0] & 0xFF, dc.pct[1] & 0xFF, dc.brake]);
      if (r.status === 0x84) console.warn('[KUMU HUB] このハブのファームは DC モーターに対応していません（0.20.0 以上が必要）');
    }
    _run(mask, fwd) {
      for (let m = 0; m < 2; m++) if (mask & (1 << m)) { dc.dir[m] = fwd ? 1 : -1; dc.pct[m] = dc.dir[m] * dc.speed[m]; }
      return this._out(mask);
    }
    _stop(mask, mode) {
      for (let m = 0; m < 2; m++) if (mask & (1 << m)) {
        dc.dir[m] = 0; dc.pct[m] = 0;
        if (mode === 'coast') dc.brake &= ~(1 << m); else dc.brake |= 1 << m;
      }
      return this._out(mask);
    }
    async runFor(a) {
      const gen = runGen, mask = dcMask(a.PORT);
      await this._run(mask, a.DIR !== 'rev');
      await sleep(Math.max(0, Scratch.Cast.toNumber(a.SEC)) * 1000);
      if (gen === runGen) await this._stop(mask, 'brake');
    }
    start(a) { return this._run(dcMask(a.PORT), a.DIR !== 'rev'); }
    stop(a) { return this._stop(dcMask(a.PORT), a.MODE); }
    setPower(a) {
      const mask = dcMask(a.PORT), n = Math.min(100, Math.abs(Math.round(Scratch.Cast.toNumber(a.N))));
      let moving = false;
      for (let m = 0; m < 2; m++) if (mask & (1 << m)) { dc.speed[m] = n; if (dc.dir[m]) { dc.pct[m] = dc.dir[m] * n; moving = true; } }
      if (moving) return this._out(mask);
    }
    power(a) { const m = dcMask(a.PORT); return m === 2 ? dc.speed[1] : dc.speed[0]; }
    _pair(a) {
      const L = Math.max(-100, Math.min(100, Math.round(Scratch.Cast.toNumber(a.L)))), Rr = Math.max(-100, Math.min(100, Math.round(Scratch.Cast.toNumber(a.R))));
      dc.pct = [L, Rr]; dc.dir = [Math.sign(L), Math.sign(Rr)];
      return this._out(3);
    }
    startPair(a) { return this._pair(a); }
    async runPairFor(a) {
      const gen = runGen;
      await this._pair(a);
      await sleep(Math.max(0, Scratch.Cast.toNumber(a.SEC)) * 1000);
      if (gen === runGen) await this._stop(3, 'brake');
    }
    stopPair(a) { return this._stop(3, a.MODE); }
  }

  // =========================================================================
  // 「ボタン」（青紫）― 本体の十字ボタンと中央ボタン（ファーム 0.20.0〜、様子の通知で届く）
  //   中央の 3 秒長押しはプログラムを止める（ハブの決まり）
  // =========================================================================
  const BUTTON_EVENT_ARG = { type: A.STRING, menu: 'EVENT', defaultValue: 'pressed' };
  const BUTTON_ARG = { type: A.STRING, menu: 'BTN', defaultValue: 'center' };
  const BUTTON_BIT = { up: 0, left: 1, right: 2, down: 3, center: 4 };
  const BUTTON_HELD_MS = 1000;
  function buttonState(name) {
    const b = link.connected && link.buttons;
    const k = BUTTON_BIT[name === undefined ? 'center' : name];
    if (!b || k === undefined || Date.now() - b.at > 2000) return null;
    return { on: !!(b.down & (1 << k)), downAt: b.downAt[k], tapAt: b.tapAt[k], count: b.count[k] };
  }
  class EVPrimeButton {
    getInfo() {
      return {
        id: 'evprimebutton',
        name: 'ボタン',
        color1: '#5B6EE1', color2: '#4A5BD0', color3: '#3B4BB8',
        blocks: [
          { opcode: 'whenButton', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: '[BTN] ボタンが [EVENT] とき',
            arguments: { BTN: BUTTON_ARG, EVENT: BUTTON_EVENT_ARG } },
          { opcode: 'isButton', blockType: Scratch.BlockType.BOOLEAN, text: '[BTN] ボタンが [EVENT]',
            arguments: { BTN: BUTTON_ARG, EVENT: BUTTON_EVENT_ARG } },
          { opcode: 'pressCount', blockType: Scratch.BlockType.REPORTER, text: '[BTN] ボタンが押された回数', arguments: { BTN: BUTTON_ARG } },
        ],
        menus: {
          BTN: { acceptReporters: false, items: [{ text: '中央', value: 'center' }, { text: '上', value: 'up' }, { text: '下', value: 'down' },
                                                  { text: '左', value: 'left' }, { text: '右', value: 'right' }] },
          EVENT: { acceptReporters: false, items: [{ text: '押された', value: 'pressed' }, { text: '離された', value: 'released' },
                                                     { text: '長押しされた', value: 'held' }] },
        },
      };
    }
    // 「押された」= 押している（短い押しは 0.3 秒だけ押している扱い）、「離された」= 押していない、「長押しされた」= 1 秒以上押している
    isButton(a) {
      if (link.hubRunning) return false;
      const s = buttonState(a.BTN);
      if (!s) return a.EVENT === 'released';
      const now = Date.now();
      if (a.EVENT === 'released') return !s.on && now - s.tapAt > 300;
      if (a.EVENT === 'held') return s.on && now - s.downAt >= BUTTON_HELD_MS;
      return s.on || now - s.tapAt < 300;
    }
    whenButton(a) { return this.isButton(a); }
    pressCount(a) { const s = buttonState(a.BTN); return s ? s.count : 0; }
  }

  // =========================================================================
  // 「ハブ通信」（黄緑）― 通信ネット。ハブどうしで値を送り合う（ファーム hubnet.h、ESP-NOW）
  //   ・ハブには数字の ID（1〜9999、ハブに保存）。ネットは自由な名前（UTF-8 24 バイトまで）、同時に 4 つまで
  //   ・開始 = 作って入る（すぐ接続中）、接続 = だれかがいるまで待つ。台数は自分を含む
  //   ・名前は 32bit ハッシュ（FNV-1a、UTF-8）で送る。値は数（float64）か文字（UTF-8 32 バイトまで）
  //   ・受け取ったものは 1 フレームに 1 つずつ「受け取ったとき」を動かす（続けて届いても値が上書きされない）
  // =========================================================================
  const NET_ARG = { type: A.STRING, defaultValue: 'A' };
  const NET_NAME_MAX = 24, NET_VALUE_MAX = 32, NET_TYPE_NUMBER = 1, NET_TYPE_TEXT = 2, NET_ID_MAX = 9999;
  const utf8 = new TextEncoder(), utf8d = new TextDecoder();
  // 文字を max バイト以内に切る（文字の途中で切らない）
  function clipUtf8(text, max) {
    const parts = [];
    let n = 0;
    for (const ch of String(text)) {
      const b = utf8.encode(ch);
      if (n + b.length > max) break;
      parts.push(b); n += b.length;
    }
    const out = new Uint8Array(n);
    let k = 0; for (const b of parts) { out.set(b, k); k += b.length; }
    return out;
  }
  const netName = v => clipUtf8(String(v).trim(), NET_NAME_MAX);
  function netHash(bytes) {
    let h = 2166136261 >>> 0;
    for (const b of bytes) { h ^= b; h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  const u32 = h => [h & 0xFF, (h >>> 8) & 0xFF, (h >>> 16) & 0xFF, (h >>> 24) & 0xFF];
  const net = {
    queue: [],          // まだ「受け取ったとき」を動かしていないもの
    current: null,      // 今のフレームで扱っているもの {net, from, value}
    fired: false,
    last: { value: 0, from: 0 },   // 「受け取った値」「送ってきたハブの ID」（はじめは 0）
    dupWarned: new Set(),
  };
  function netFire() {
    if (net.fired || !net.queue.length) return;
    net.current = net.queue.shift();
    net.last = { value: net.current.value, from: net.current.from };
    net.fired = true;
    const rt = Scratch.vm && Scratch.vm.runtime;
    if (rt) rt.startHats('evprimecomm_whenNetReceived');
  }
  link.onNet = p => {
    const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
    const type = p[6], body = p.subarray(7);
    const value = (type === NET_TYPE_NUMBER && body.length === 8) ? dv.getFloat64(7, true) : utf8d.decode(body);
    if (net.queue.length < 32) net.queue.push({ net: dv.getUint32(0, true), from: dv.getUint16(4, true), value });
    netFire();
  };
  link.onNetState = st => {
    for (const [h, n] of st.nets) {
      if (n.dup && !net.dupWarned.has(h)) {
        net.dupWarned.add(h);
        console.warn(`[KUMU HUB] 通信ネットに同じ ID（${st.id}）のハブがいます。「ハブのIDを … に設定する」で別の番号にしてください`);
      }
      if (!n.dup) net.dupWarned.delete(h);
    }
  };
  {
    const rt = Scratch.vm && Scratch.vm.runtime;
    // そのフレームで「受け取ったとき」を判定し終えたら、次のものへ
    if (rt) rt.on('AFTER_EXECUTE', () => { if (net.fired) { net.fired = false; net.current = null; netFire(); } });
  }
  function netInfo(name) {
    const st = link.connected && link.net;
    return st ? st.nets.get(netHash(netName(name))) : undefined;
  }
  function warnStatus(r, what) {
    if (r.status === 0x84) console.warn('[KUMU HUB] このハブのファームは通信ネットに対応していません（0.7.0 以上が必要）');
    else if (r.status === 0x89) console.warn('[KUMU HUB] 通信ネットは同時に 4 つまでです（使わないネットの接続を解除してください）');
    else if (r.status === 0x8A) console.warn(`[KUMU HUB] ${what}: その通信ネットに接続していません（開始するか、接続してから送ってください）`);
    else if (r.status === 0x88) console.warn('[KUMU HUB] 通信ネット: 短い間に送りすぎです（少し待ってから送ってください）');
  }

  class EVPrimeComm {
    getInfo() {
      return {
        id: 'evprimecomm',
        name: 'ハブ通信',
        color1: '#8DB83A', color2: '#7EA632', color3: '#6C8F2A',
        blocks: [
          { opcode: 'setHubId', blockType: Scratch.BlockType.COMMAND, text: 'ハブのIDを [ID] に設定する',
            arguments: { ID: { type: A.NUMBER, defaultValue: 1 } } },
          { opcode: 'hubId', blockType: Scratch.BlockType.REPORTER, text: 'ハブのID' },
          '---',
          { opcode: 'netStart', blockType: Scratch.BlockType.COMMAND, text: '通信ネット [NET] を開始する', arguments: { NET: NET_ARG } },
          { opcode: 'netJoin', blockType: Scratch.BlockType.COMMAND, text: '通信ネット [NET] に接続する', arguments: { NET: NET_ARG } },
          { opcode: 'netLeave', blockType: Scratch.BlockType.COMMAND, text: '通信ネット [NET] の接続を解除する', arguments: { NET: NET_ARG } },
          { opcode: 'netConnected', blockType: Scratch.BlockType.BOOLEAN, text: '通信ネット [NET] に接続している', arguments: { NET: NET_ARG } },
          { opcode: 'netCount', blockType: Scratch.BlockType.REPORTER, text: '通信ネット [NET] の接続台数', arguments: { NET: NET_ARG } },
          '---',
          { opcode: 'netSendTo', blockType: Scratch.BlockType.COMMAND, text: '通信ネット [NET] のID [TO] に [VALUE] の値を送る',
            arguments: { NET: NET_ARG, TO: { type: A.NUMBER, defaultValue: 2 }, VALUE: { type: A.STRING, defaultValue: 'hello' } } },
          { opcode: 'netSendAll', blockType: Scratch.BlockType.COMMAND, text: '通信ネット [NET] の全体に [VALUE] の値を送る',
            arguments: { NET: NET_ARG, VALUE: { type: A.STRING, defaultValue: 'hello' } } },
          { opcode: 'whenNetReceived', blockType: Scratch.BlockType.HAT, isEdgeActivated: false, text: '通信ネット [NET] で値を受け取ったとき',
            arguments: { NET: NET_ARG } },
          { opcode: 'receivedValue', blockType: Scratch.BlockType.REPORTER, text: '受け取った値' },
          { opcode: 'senderId', blockType: Scratch.BlockType.REPORTER, text: '送ってきたハブのID' },
        ],
      };
    }
    async setHubId(args) {
      const id = clamp(Math.round(Number(args.ID) || 1), 1, NET_ID_MAX);
      warnStatus(await link.send(OP.NET_SET_ID, [id & 0xFF, id >> 8]), 'ID');
    }
    hubId() { return link.connected && link.net ? link.net.id : 0; }
    async netStart(args) { warnStatus(await link.send(OP.NET_START, [...netName(args.NET)]), '開始'); }
    async netJoin(args) { warnStatus(await link.send(OP.NET_JOIN, [...netName(args.NET)]), '接続'); }
    async netLeave(args) { warnStatus(await link.send(OP.NET_LEAVE, u32(netHash(netName(args.NET)))), '解除'); }
    netConnected(args) { const n = netInfo(args.NET); return !!n && n.state === 2; }
    netCount(args) { const n = netInfo(args.NET); return n && n.state === 2 ? n.count : 0; }
    async _send(name, to, v) {
      const num = typeof v === 'number' ? v : (String(v).trim() !== '' ? Number(v) : NaN);
      let type, body;
      if (Number.isFinite(num)) { type = NET_TYPE_NUMBER; body = new Uint8Array(8); new DataView(body.buffer).setFloat64(0, num, true); }
      else { type = NET_TYPE_TEXT; body = clipUtf8(v, NET_VALUE_MAX); }
      warnStatus(await link.send(OP.NET_SEND, [...u32(netHash(netName(name))), to & 0xFF, to >> 8, type, ...body]), '送る');
    }
    netSendTo(args) { return this._send(args.NET, clamp(Math.round(Number(args.TO) || 0), 1, NET_ID_MAX), args.VALUE); }
    netSendAll(args) { return this._send(args.NET, 0, args.VALUE); }
    whenNetReceived(args) { return !!net.current && net.current.net === netHash(netName(args.NET)); }
    receivedValue() { return net.last.value; }
    senderId() { return net.last.from; }
  }

  // 赤外線の値: "0x45" も "69" も読む
  const irNum = (v, lo, hi) => { const n = Math.round(Number(String(v).trim())); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : lo; };
  const irTimes = v => irNum(v, 1, 10);
  const irHexBytes = v => {
    const s = String(v).replace(/0x/gi, ' ').trim();
    const parts = /[\s,]/.test(s) ? s.split(/[\s,]+/) : (s.match(/../g) || []);
    const out = [];
    for (const p of parts) { if (!p) continue; const n = parseInt(p, 16); if (!Number.isFinite(n) || n > 255 || !/^[0-9a-f]+$/i.test(p)) return []; out.push(n); }
    return out;
  };

  // =========================================================================
  // 「画面・LED」（紫）
  // =========================================================================
  // ---- 本体の画面・LED（ファーム 0.20.0〜。番号は evprime_ui/kumu_screen.h の Sub と同じ）----
  const SCR = { RESET: 0, BG: 1, ROW: 2, ROW_CLEAR: 3, SIZE: 4, ALIGN: 5, TEXT_COLOR: 6, BIG: 7, GRAPH_ADD: 8, GRAPH_RANGE: 9,
    GRAPH_COLOR: 10, GRAPH_CLEAR: 11, METER: 12, METER_RANGE: 13, METER_COLOR: 14, FACE: 15, EYE_COLOR: 16, CLEAR: 17,
    BRIGHT: 18, LED: 19, LED_RESET: 20, SCREEN_RESET: 21, PC_RUN: 22 };
  const scrEnc = new TextEncoder();
  // 「ずっと」の中で同じ表示を何度も送らない（行の文字・大きな文字・メーターだけ）。ほかの命令を送ったら忘れる
  const scrLast = new Map();
  function colorHex(c) {
    const o = Scratch.Cast.toRgbColorObject(c);
    return '#' + [o.r, o.g, o.b].map(v => v.toString(16).padStart(2, '0')).join('');
  }
  async function screenCmd(sub, ...args) {
    if (!link.connected) { scrLast.clear(); return; }
    const text = args.map(v => String(v)).join('\x1f');
    const dedupe = sub === SCR.ROW || sub === SCR.BIG || sub === SCR.METER;
    const key = sub === SCR.ROW ? `${sub}:${args[0]}` : String(sub);
    if (dedupe && scrLast.get(key) === text) return;
    if (!dedupe || [...scrLast.keys()].some(k => k.split(':')[0] !== String(sub))) scrLast.clear();
    let body = scrEnc.encode(text);
    if (body.length > 58) {   // 1 回で送れる長さ（文字の途中で切らない）
      let n = 58; while (n > 0 && (body[n] & 0xC0) === 0x80) n--;
      body = body.subarray(0, n);
    }
    const r = await link.send(OP.SCREEN, [sub, ...body]);
    if (r.status === 0x84) { console.warn('[KUMU HUB] このハブのファームは画面のブロックに対応していません（0.20.0 以上が必要）'); return; }
    if (dedupe) scrLast.set(key, text);
  }
  class EVPrimeDisplay {
    getInfo() {
      const COLOR = (v) => ({ type: A.COLOR, defaultValue: v });
      return {
        id: 'evprimedisplay',
        name: '画面・LED',
        color1: '#9966FF', color2: '#855CD6', color3: '#774DCB',
        blocks: [
          { blockType: Scratch.BlockType.LABEL, text: '本体の画面（文字）' },
          { opcode: 'showRow', blockType: Scratch.BlockType.COMMAND, text: '画面の [ROW] 行目に [TEXT] を表示する',
            arguments: { ROW: { type: A.NUMBER, menu: 'ROW', defaultValue: '1' }, TEXT: { type: A.STRING, defaultValue: 'こんにちは' } } },
          { opcode: 'setTextSize', blockType: Scratch.BlockType.COMMAND, text: '画面の [ROW] 行目の文字の大きさを [SIZE] にする',
            arguments: { ROW: { type: A.NUMBER, menu: 'ROWALL', defaultValue: '1' }, SIZE: { type: A.STRING, menu: 'SIZE', defaultValue: '2' } } },
          { opcode: 'setAlign', blockType: Scratch.BlockType.COMMAND, text: '画面の [ROW] 行目の文字を [ALIGN] にそろえる',
            arguments: { ROW: { type: A.NUMBER, menu: 'ROWALL', defaultValue: '1' }, ALIGN: { type: A.STRING, menu: 'ALIGN', defaultValue: '1' } } },
          { opcode: 'setTextColor', blockType: Scratch.BlockType.COMMAND, text: '画面の [ROW] 行目の文字の色を [COLOR] にする',
            arguments: { ROW: { type: A.NUMBER, menu: 'ROWALL', defaultValue: '1' }, COLOR: COLOR('#ffffff') } },
          { opcode: 'clearRow', blockType: Scratch.BlockType.COMMAND, text: '画面の [ROW] 行目を消す',
            arguments: { ROW: { type: A.NUMBER, menu: 'ROWALL', defaultValue: '1' } } },
          { opcode: 'showBig', blockType: Scratch.BlockType.COMMAND, text: '画面の真ん中に [TEXT] を大きく表示する',
            arguments: { TEXT: { type: A.STRING, defaultValue: '123' } } },
          { blockType: Scratch.BlockType.LABEL, text: '本体の画面（グラフ・メーター）' },
          { opcode: 'graphAdd', blockType: Scratch.BlockType.COMMAND, text: 'グラフ [G] に [V] を足す',
            arguments: { G: { type: A.STRING, menu: 'GRAPH', defaultValue: '1' }, V: { type: A.NUMBER, defaultValue: 50 } } },
          { opcode: 'graphRange', blockType: Scratch.BlockType.COMMAND, text: 'グラフの範囲を [MIN] から [MAX] にする',
            arguments: { MIN: { type: A.NUMBER, defaultValue: 0 }, MAX: { type: A.NUMBER, defaultValue: 100 } } },
          { opcode: 'graphColor', blockType: Scratch.BlockType.COMMAND, text: 'グラフ [G] の色を [COLOR] にする',
            arguments: { G: { type: A.STRING, menu: 'GRAPH', defaultValue: '1' }, COLOR: COLOR('#5dcaa5') } },
          { opcode: 'graphClear', blockType: Scratch.BlockType.COMMAND, text: 'グラフを消す' },
          '---',
          { opcode: 'meter', blockType: Scratch.BlockType.COMMAND, text: 'メーターに [V] を表示する', arguments: { V: { type: A.NUMBER, defaultValue: 50 } } },
          { opcode: 'meterRange', blockType: Scratch.BlockType.COMMAND, text: 'メーターの範囲を [MIN] から [MAX] にする',
            arguments: { MIN: { type: A.NUMBER, defaultValue: 0 }, MAX: { type: A.NUMBER, defaultValue: 100 } } },
          { opcode: 'meterColor', blockType: Scratch.BlockType.COMMAND, text: 'メーターの色を [COLOR] にする', arguments: { COLOR: COLOR('#378add') } },
          { blockType: Scratch.BlockType.LABEL, text: '本体の画面（顔）' },
          { opcode: 'face', blockType: Scratch.BlockType.COMMAND, text: '顔を [FACE] にする',
            arguments: { FACE: { type: A.STRING, menu: 'FACE', defaultValue: 'normal' } } },
          { opcode: 'eyeColor', blockType: Scratch.BlockType.COMMAND, text: '目の色を [COLOR] にする', arguments: { COLOR: COLOR('#f7e3a1') } },
          { blockType: Scratch.BlockType.LABEL, text: '本体の画面（全体）' },
          { opcode: 'setBg', blockType: Scratch.BlockType.COMMAND, text: '画面の背景を [COLOR] にする', arguments: { COLOR: COLOR('#000000') } },
          { opcode: 'clear', blockType: Scratch.BlockType.COMMAND, text: '画面を消す' },
          { opcode: 'setBrightness', blockType: Scratch.BlockType.COMMAND, text: '画面の明るさを [N] % にする',
            arguments: { N: { type: A.NUMBER, defaultValue: 100 } } },
          { opcode: 'screenReset', blockType: Scratch.BlockType.COMMAND, text: '画面をいつもの表示にもどす' },
          { blockType: Scratch.BlockType.LABEL, text: '本体の LED' },
          { opcode: 'setLed', blockType: Scratch.BlockType.COMMAND, text: 'LED [LED] を [COLOR] にする',
            arguments: { LED: { type: A.STRING, menu: 'LED', defaultValue: '0' }, COLOR: COLOR('#ff8a1f') } },
          { opcode: 'ledOff', blockType: Scratch.BlockType.COMMAND, text: 'LED [LED] を消す',
            arguments: { LED: { type: A.STRING, menu: 'LED', defaultValue: '0' } } },
          { opcode: 'ledReset', blockType: Scratch.BlockType.COMMAND, text: 'LED をいつもの光り方にもどす' },
          { blockType: Scratch.BlockType.LABEL, text: 'ジョイスティックの LED' },
          { opcode: 'setJoyLed', blockType: Scratch.BlockType.COMMAND, text: '[PORT] のジョイスティックのLEDを [COLOR] にする',
            arguments: { PORT: PORT_ARG, COLOR: { type: A.COLOR, defaultValue: '#ff0000' } } },
          { opcode: 'joyLedOff', blockType: Scratch.BlockType.COMMAND, text: '[PORT] のジョイスティックのLEDを消す', arguments: { PORT: PORT_ARG } },
          { blockType: Scratch.BlockType.LABEL, text: 'キースイッチの LED' },
          { opcode: 'setKeyLed', blockType: Scratch.BlockType.COMMAND, text: '[PORT] のキースイッチのLEDを [COLOR] にする',
            arguments: { PORT: PORT_ARG, COLOR: { type: A.COLOR, defaultValue: '#00ff00' } } },
          { opcode: 'keyLedOff', blockType: Scratch.BlockType.COMMAND, text: '[PORT] のキースイッチのLEDを消す', arguments: { PORT: PORT_ARG } },
          // 前の仮のブロック（保存したプロジェクトのため。パレットには出さない）
          { opcode: 'showText', blockType: Scratch.BlockType.COMMAND, text: '画面に [TEXT] を表示する', hideFromPalette: true,
            arguments: { TEXT: { type: A.STRING, defaultValue: 'Hello' } } },
          { opcode: 'showIcon', blockType: Scratch.BlockType.COMMAND, text: '画面に [ICON] を表示する', hideFromPalette: true,
            arguments: { ICON: { type: A.STRING, menu: 'FACE', defaultValue: 'happy' } } },
        ],
        menus: {
          ROW: { acceptReporters: true, items: ['1', '2', '3', '4'] },
          ROWALL: { acceptReporters: true, items: [{ text: '1', value: '1' }, { text: '2', value: '2' }, { text: '3', value: '3' }, { text: '4', value: '4' }, { text: '全部', value: '0' }] },
          SIZE: { acceptReporters: false, items: [{ text: '小', value: '1' }, { text: '中', value: '2' }, { text: '大', value: '3' }, { text: '特大', value: '4' }] },
          ALIGN: { acceptReporters: false, items: [{ text: '左', value: '0' }, { text: '中央', value: '1' }, { text: '右', value: '2' }] },
          GRAPH: { acceptReporters: false, items: ['1', '2'] },
          FACE: { acceptReporters: true, items: [{ text: 'ふつう', value: 'normal' }, { text: 'にっこり', value: 'happy' }, { text: 'びっくり', value: 'surprise' },
                                                  { text: 'ねむい', value: 'sleepy' }, { text: 'かなしい', value: 'sad' }, { text: 'おこる', value: 'angry' }, { text: 'ウインク', value: 'wink' }] },
          LED: { acceptReporters: true, items: [{ text: '全部', value: '0' }, '1', '2', '3', '4', '5'] },
          PORT: PORT_MENU,
        },
      };
    }
    // 色は Scratch の色（"#rrggbb"）。ハブの命令 PORT_LED [ポート][R][G][B]
    async setJoyLed(args, kind = USE.JOY) {
      link.use(portIndex(args.PORT), kind);
      const c = Scratch.Cast.toRgbColorObject(args.COLOR);
      const r = await link.send(OP.PORT_LED, [portIndex(args.PORT), c.r, c.g, c.b]);
      if (r.status === 0x84) console.warn('[KUMU HUB] このハブのファームは LED の色に対応していません（0.9.0 以上が必要）');
    }
    async joyLedOff(args, kind = USE.JOY) { link.use(portIndex(args.PORT), kind); await link.send(OP.PORT_LED, [portIndex(args.PORT), 0, 0, 0]); }
    // キースイッチの LED も同じ命令（ポートに挿さっている方の LED が変わる）
    setKeyLed(args) { return this.setJoyLed(args, USE.KEY); }
    keyLedOff(args) { return this.joyLedOff(args, USE.KEY); }

    // 本体の画面・LED: ハブの命令 SCREEN [番号][引数を 0x1F で区切った文字]（ファーム 0.20.0〜、kumu_screen.h と同じ番号）
    showRow(a) { return screenCmd(SCR.ROW, a.ROW, a.TEXT); }
    setTextSize(a) { return screenCmd(SCR.SIZE, a.ROW, a.SIZE); }
    setAlign(a) { return screenCmd(SCR.ALIGN, a.ROW, a.ALIGN); }
    setTextColor(a) { return screenCmd(SCR.TEXT_COLOR, a.ROW, colorHex(a.COLOR)); }
    clearRow(a) { return screenCmd(SCR.ROW_CLEAR, a.ROW); }
    showBig(a) { return screenCmd(SCR.BIG, a.TEXT); }
    graphAdd(a) { return screenCmd(SCR.GRAPH_ADD, a.G, Scratch.Cast.toNumber(a.V)); }
    graphRange(a) { return screenCmd(SCR.GRAPH_RANGE, Scratch.Cast.toNumber(a.MIN), Scratch.Cast.toNumber(a.MAX)); }
    graphColor(a) { return screenCmd(SCR.GRAPH_COLOR, a.G, colorHex(a.COLOR)); }
    graphClear() { return screenCmd(SCR.GRAPH_CLEAR); }
    meter(a) { return screenCmd(SCR.METER, Scratch.Cast.toNumber(a.V)); }
    meterRange(a) { return screenCmd(SCR.METER_RANGE, Scratch.Cast.toNumber(a.MIN), Scratch.Cast.toNumber(a.MAX)); }
    meterColor(a) { return screenCmd(SCR.METER_COLOR, colorHex(a.COLOR)); }
    face(a) { return screenCmd(SCR.FACE, a.FACE); }
    eyeColor(a) { return screenCmd(SCR.EYE_COLOR, colorHex(a.COLOR)); }
    setBg(a) { return screenCmd(SCR.BG, colorHex(a.COLOR)); }
    clear() { return screenCmd(SCR.CLEAR); }
    setBrightness(a) { return screenCmd(SCR.BRIGHT, Scratch.Cast.toNumber(a.N)); }
    screenReset() { return screenCmd(SCR.SCREEN_RESET); }
    setLed(a) { return screenCmd(SCR.LED, a.LED === undefined ? '0' : a.LED, colorHex(a.COLOR)); }
    ledOff(a) { return screenCmd(SCR.LED, a.LED === undefined ? '0' : a.LED, '#000000'); }
    ledReset() { return screenCmd(SCR.LED_RESET); }
    showText(a) { return screenCmd(SCR.BIG, a.TEXT); }
    showIcon(a) { return screenCmd(SCR.FACE, a.ICON); }
  }

  // =========================================================================
  // 「音」（マゼンタ）― 本体のスピーカー（ファーム 0.20.0〜）
  //   ハブの命令 SOUND [1 音][Hz u16][ms u16（0 = 止めるまで）] / [2 止める] / [3 効果音][番号] / [4 音量][%]
  //   音量はハブの音量設定（本体のメニュー）に掛かる。鳴り始めは少し遅れる（スピーカーのアンプを入れるため、約 0.17 秒）
  // =========================================================================
  const SFX = { move: 0, select: 1, back: 2, write: 3, ble: 4, boot: 5, off: 6, alarm: 7, disc: 8, lowbat: 9, warn: 10 };
  const snd = { volume: 100 };
  async function soundCmd(bytes) {
    const r = await link.send(OP.SOUND, bytes);
    if (r.status === 0x84) console.warn('[KUMU HUB] このハブのファームは音のブロックに対応していません（0.20.0 以上が必要）');
  }
  function noteHz(n) { return 440 * Math.pow(2, (Scratch.Cast.toNumber(n) - 69) / 12); }
  class EVPrimeSound {
    getInfo() {
      return {
        id: 'evprimesound',
        name: '音',
        color1: '#CF63CF', color2: '#C94FC9', color3: '#BD42BD',
        blocks: [
          { opcode: 'beepFor', blockType: Scratch.BlockType.COMMAND, text: 'ビープ音 [NOTE] を [SEC] 秒鳴らす',
            arguments: { NOTE: { type: A.NOTE, defaultValue: 60 }, SEC: { type: A.NUMBER, defaultValue: 0.2 } } },
          { opcode: 'beep', blockType: Scratch.BlockType.COMMAND, text: 'ビープ音 [NOTE] を鳴らす',
            arguments: { NOTE: { type: A.NOTE, defaultValue: 60 } } },
          { opcode: 'stopSound', blockType: Scratch.BlockType.COMMAND, text: '音を止める' },
          { opcode: 'playEffect', blockType: Scratch.BlockType.COMMAND, text: '効果音 [SFX] を鳴らす',
            arguments: { SFX: { type: A.STRING, menu: 'SFX', defaultValue: 'select' } } },
          '---',
          { opcode: 'setVolume', blockType: Scratch.BlockType.COMMAND, text: '音量を [N] % にする',
            arguments: { N: { type: A.NUMBER, defaultValue: 100 } } },
          { opcode: 'volume', blockType: Scratch.BlockType.REPORTER, text: '音量' },
        ],
        menus: {
          SFX: { acceptReporters: false, items: [{ text: 'ピッ', value: 'move' }, { text: '決定', value: 'select' }, { text: 'もどる', value: 'back' },
            { text: 'できた', value: 'write' }, { text: 'つながった', value: 'ble' }, { text: '起動', value: 'boot' }, { text: 'おわり', value: 'off' },
            { text: 'アラーム', value: 'alarm' }, { text: '注意', value: 'warn' }] },
        },
      };
    }
    async beepFor(a) {
      const gen = runGen, sec = Math.max(0, Scratch.Cast.toNumber(a.SEC));
      const ms = Math.min(65535, Math.round(sec * 1000));
      const hz = Math.round(noteHz(a.NOTE));
      if (ms > 0) await soundCmd([1, hz & 0xFF, hz >> 8, ms & 0xFF, ms >> 8]);
      await sleep(sec * 1000);
      if (gen !== runGen) return;
    }
    beep(a) { const hz = Math.round(noteHz(a.NOTE)); return soundCmd([1, hz & 0xFF, hz >> 8, 0, 0]); }
    stopSound() { return soundCmd([2]); }
    playEffect(a) { const k = SFX[a.SFX]; if (k !== undefined) return soundCmd([3, k]); }
    setVolume(a) { snd.volume = Math.max(0, Math.min(100, Math.round(Scratch.Cast.toNumber(a.N)))); return soundCmd([4, snd.volume]); }
    volume() { return snd.volume; }
  }

  // =========================================================================
  // 「センサー」（水色）― 距離・モーション・方位（AtomS3R）、カラー（XIAO 版ボード）
  // =========================================================================
  function isTilted(dir) {
    const m = link.motion();
    if (!m) return false;
    const front = m.pitch <= -TILT_DEG, back = m.pitch >= TILT_DEG;   // 前側が下がる = ピッチ −
    const left = m.roll <= -TILT_DEG, right = m.roll >= TILT_DEG;     // 右側が下がる = ロール +
    switch (dir) {
      case 'front': return front;
      case 'back':  return back;
      case 'left':  return left;
      case 'right': return right;
      default:      return front || back || left || right;
    }
  }
  function joyDir(port, dir) {
    const j = link.joystick(port);
    if (!j) return false;
    switch (dir) {
      case 'up':     return j.y >= JOY_TILT_PCT;
      case 'down':   return j.y <= -JOY_TILT_PCT;
      case 'left':   return j.x <= -JOY_TILT_PCT;
      case 'right':  return j.x >= JOY_TILT_PCT;
      case 'center': return Math.abs(j.x) < JOY_TILT_PCT && Math.abs(j.y) < JOY_TILT_PCT;
      default:       return Math.abs(j.x) >= JOY_TILT_PCT || Math.abs(j.y) >= JOY_TILT_PCT;   // どれか
    }
  }
  function isOrientation(face) { const m = link.motion(); return !!m && m.orient === face; }
  function gestureWithin(g, ms) { return !!link.motion() && Date.now() - link.gestAt[g] < ms; }
  function dirIndex(h) { return Math.floor(((h + 22.5) % 360 + 360) % 360 / 45); }
  function facing(dir) { const c = link.heading(); return !!c && DIRS8[dirIndex(c.heading)] === dir; }
  function angle(axis) {
    const m = link.motion();
    if (!m) return 0;
    return Math.round(axis === 'pitch' ? m.pitch : axis === 'roll' ? m.roll : m.yaw);
  }
  // mm → 指定単位。物体なし・未接続は -1（SPIKE と同じ）
  function distIn(port, unit) {
    const x = link.distance(port);
    if (!x || !x.valid) return -1;
    const cm = x.mm / 10;
    switch (unit) {
      case 'cm':   return Math.round(cm * 10) / 10;
      case 'mm':   return x.mm;
      case 'inch': return Math.round(cm / 2.54 * 10) / 10;
      default:     return Math.min(100, Math.round(cm * 100 / PCT_FULL_CM));   // %
    }
  }
  function compare(port, cmp, value, unit) {
    const v = distIn(port, unit), t = Number(value) || 0;
    if (v < 0) return cmp === 'farther' && !!link.distance(port);   // 物体なし = 「より遠い」だけ真
    if (cmp === 'closer')  return v < t;
    if (cmp === 'farther') return v > t;
    return Math.round(v) === Math.round(t);                       // ちょうど: 表示単位の整数で比較
  }

  // ポート（A〜D → 0〜3）。古いプロジェクト（ポートなし）は A
  //   0 = AtomS3R 本体の Grove、1〜4 = 拡張ボードの A〜D。TLV の id = 0xA0 + この番号。ポートなし（古いプロジェクト）は本体
  const PORTS = ['ATOM', 'A', 'B', 'C', 'D'];
  const portIndex = v => Math.max(0, PORTS.indexOf(String(v === undefined ? 'atom' : v).trim().toUpperCase()));
  const PORT_ARG = { type: A.STRING, menu: 'PORT', defaultValue: 'A' };   // 最初は拡張ボードの A（本体はおまけ）
  const PORT_MENU = { acceptReporters: false, items: [...['A', 'B', 'C', 'D'].map(p => ({ text: p, value: p })), { text: 'AtomS3R本体', value: 'atom' }] };
  // ポートを選ぶブロック: 文の前に「[ポート] の」を付ける
  const PORT_BLOCKS = new Set(['whenDistance', 'isDistance', 'distance', 'detected', 'sensorConnected',
    'whenColor', 'isColor', 'colorName', 'reflectCompare', 'reflect', 'rawValue', 'colorConnected',
    'whenJoyDir', 'whenJoyReleased', 'whenJoyButton', 'isJoyDir', 'isJoyButton', 'joyValue', 'joyConnected',
    'whenKeyPressed', 'whenKeyReleased', 'isKeyPressed', 'keyConnected',
    'whenLimitPressed', 'whenLimitReleased', 'isLimitPressed', 'limitConnected',
    'envValue', 'whenEnv', 'isEnv', 'envConnected',
    'whenNfcTouched', 'isNfcCard', 'nfcId', 'nfcConnected']);
  function withPort(blocks) {
    return blocks.map(b => (b && b.opcode && PORT_BLOCKS.has(b.opcode))
      ? { ...b, text: `[PORT] の${b.text}`, arguments: { PORT: PORT_ARG, ...(b.arguments || {}) } } : b);
  }

  const envPick = (e, q) => (q === 'humidity' ? e.humidity : q === 'pressure' ? e.pressure : e.temp);

  class EVPrimeSensor {
    getInfo() {
      return {
        id: 'evprimedistance',
        name: 'センサー',
        color1: '#34CCF1', color2: '#00A8C9', color3: '#0093B0',   // SPIKE のセンサーと同じ水色（ユーザーの画像から 2026-11-24）
        blocks: withPort([
          { opcode: 'portDevice', blockType: Scratch.BlockType.REPORTER, text: '[PORT] につながっているセンサー', arguments: { PORT: PORT_ARG } },
          { blockType: Scratch.BlockType.LABEL, text: '距離センサー（Unit Ultrasonic I2C）' },
          { blockType: Scratch.BlockType.BUTTON, text: '🔗 スイッチサイエンスで見る', func: 'linkDistance' },
          { opcode: 'whenDistance', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: '距離センサーが [CMP] [VALUE] [UNIT] のとき',
            arguments: { CMP: { type: A.STRING, menu: 'CMP', defaultValue: 'closer' }, VALUE: { type: A.NUMBER, defaultValue: 15 },
                         UNIT: { type: A.STRING, menu: 'UNIT', defaultValue: 'cm' } } },
          { opcode: 'isDistance', blockType: Scratch.BlockType.BOOLEAN, text: '距離センサーが [CMP] [VALUE] [UNIT]',
            arguments: { CMP: { type: A.STRING, menu: 'CMP', defaultValue: 'closer' }, VALUE: { type: A.NUMBER, defaultValue: 15 },
                         UNIT: { type: A.STRING, menu: 'UNIT', defaultValue: 'cm' } } },
          { opcode: 'distance', blockType: Scratch.BlockType.REPORTER, text: '距離センサーの距離 [UNIT]',
            arguments: { UNIT: { type: A.STRING, menu: 'UNIT', defaultValue: 'cm' } } },
          { opcode: 'sensorConnected', hideFromPalette: true, blockType: Scratch.BlockType.BOOLEAN, text: '距離センサーがつながっている' },
          { blockType: Scratch.BlockType.LABEL, text: 'カラーセンサー（Color Unit）' },
          { blockType: Scratch.BlockType.BUTTON, text: '🔗 スイッチサイエンスで見る', func: 'linkColor' },
          { opcode: 'whenColor', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: 'カラーセンサーの色が [COLOR] のとき',
            arguments: { COLOR: { type: A.STRING, menu: 'COLOR', defaultValue: '赤' } } },
          { opcode: 'isColor', blockType: Scratch.BlockType.BOOLEAN, text: 'カラーセンサーの色が [COLOR]',
            arguments: { COLOR: { type: A.STRING, menu: 'COLOR', defaultValue: '赤' } } },
          { opcode: 'colorName', blockType: Scratch.BlockType.REPORTER, text: 'カラーセンサーの色' },
          { opcode: 'reflectCompare', blockType: Scratch.BlockType.BOOLEAN, text: 'カラーセンサーの反射光が [CMP] [VALUE] %',
            arguments: { CMP: { type: A.STRING, menu: 'RCMP', defaultValue: '<' }, VALUE: { type: A.NUMBER, defaultValue: 50 } } },
          { opcode: 'reflect', blockType: Scratch.BlockType.REPORTER, text: 'カラーセンサーの反射光' },
          { opcode: 'rawValue', blockType: Scratch.BlockType.REPORTER, text: 'カラーセンサーの [CH] の値',
            arguments: { CH: { type: A.STRING, menu: 'CH', defaultValue: 'r' } } },
          { opcode: 'colorConnected', hideFromPalette: true, blockType: Scratch.BlockType.BOOLEAN, text: 'カラーセンサーがつながっている' },
          { opcode: 'learnColor', blockType: Scratch.BlockType.COMMAND, text: 'カラーセンサーで今の色を [COLOR] として覚える',
            arguments: { COLOR: { type: A.STRING, menu: 'COLOR', defaultValue: '赤' } } },
          { opcode: 'forgetColors', blockType: Scratch.BlockType.COMMAND, text: 'カラーセンサーの覚えた色を消す' },
          { blockType: Scratch.BlockType.LABEL, text: 'ジョイスティック（Unit Joystick2）' },
          { blockType: Scratch.BlockType.BUTTON, text: '🔗 スイッチサイエンスで見る', func: 'linkJoystick' },
          { opcode: 'whenJoyDir', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: 'ジョイスティックが [JDIR] のとき',
            arguments: { JDIR: { type: A.STRING, menu: 'JDIR', defaultValue: 'up' } } },
          { opcode: 'whenJoyReleased', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: 'ジョイスティックを離したとき' },
          { opcode: 'whenJoyButton', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: 'ジョイスティックのボタンが押されたとき' },
          { opcode: 'isJoyDir', blockType: Scratch.BlockType.BOOLEAN, text: 'ジョイスティックが [JDIR]',
            arguments: { JDIR: { type: A.STRING, menu: 'JDIR', defaultValue: 'up' } } },
          { opcode: 'isJoyButton', blockType: Scratch.BlockType.BOOLEAN, text: 'ジョイスティックのボタンが押されている' },
          { opcode: 'joyValue', blockType: Scratch.BlockType.REPORTER, text: 'ジョイスティックの [JAXIS]',
            arguments: { JAXIS: { type: A.STRING, menu: 'JAXIS', defaultValue: 'x' } } },
          { opcode: 'joyConnected', hideFromPalette: true, blockType: Scratch.BlockType.BOOLEAN, text: 'ジョイスティックがつながっている' },
          { blockType: Scratch.BlockType.LABEL, text: 'キースイッチ（Unit Key）' },
          { blockType: Scratch.BlockType.BUTTON, text: '🔗 スイッチサイエンスで見る', func: 'linkKey' },
          { opcode: 'whenKeyPressed', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: 'キースイッチが押されたとき' },
          { opcode: 'whenKeyReleased', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: 'キースイッチが離されたとき' },
          { opcode: 'isKeyPressed', blockType: Scratch.BlockType.BOOLEAN, text: 'キースイッチが押されている' },
          { opcode: 'keyConnected', hideFromPalette: true, blockType: Scratch.BlockType.BOOLEAN, text: 'キースイッチがつながっている' },
          // リミットスイッチ（Unit Limit）: 線の作りがキースイッチと同じ（白 = 押すと Low、黄はつながっていない）で、ハブからは見分けられない。
          // ハブは「スイッチ」として読み、キースイッチ・リミットスイッチどちらのブロックでも同じ値になる
          { blockType: Scratch.BlockType.LABEL, text: 'リミットスイッチ（Unit Limit）' },
          { blockType: Scratch.BlockType.BUTTON, text: '🔗 スイッチサイエンスで見る', func: 'linkLimit' },
          { opcode: 'whenLimitPressed', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: 'リミットスイッチが押されたとき' },
          { opcode: 'whenLimitReleased', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: 'リミットスイッチが離されたとき' },
          { opcode: 'isLimitPressed', blockType: Scratch.BlockType.BOOLEAN, text: 'リミットスイッチが押されている' },
          { opcode: 'limitConnected', hideFromPalette: true, blockType: Scratch.BlockType.BOOLEAN, text: 'リミットスイッチがつながっている' },
          { blockType: Scratch.BlockType.LABEL, text: '温湿度・気圧センサー（Unit ENV）' },
          { blockType: Scratch.BlockType.BUTTON, text: '🔗 スイッチサイエンスで見る', func: 'linkEnv' },
          { opcode: 'whenEnv', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: '[ENVQ] が [RCMP] [VALUE] のとき',
            arguments: { ENVQ: { type: A.STRING, menu: 'ENVQ', defaultValue: 'temp' }, RCMP: { type: A.STRING, menu: 'RCMP', defaultValue: '>' }, VALUE: { type: A.NUMBER, defaultValue: 25 } } },
          { opcode: 'isEnv', blockType: Scratch.BlockType.BOOLEAN, text: '[ENVQ] が [RCMP] [VALUE]',
            arguments: { ENVQ: { type: A.STRING, menu: 'ENVQ', defaultValue: 'temp' }, RCMP: { type: A.STRING, menu: 'RCMP', defaultValue: '>' }, VALUE: { type: A.NUMBER, defaultValue: 25 } } },
          { opcode: 'envValue', blockType: Scratch.BlockType.REPORTER, text: '[ENVQ]',
            arguments: { ENVQ: { type: A.STRING, menu: 'ENVQ', defaultValue: 'temp' } } },
          { opcode: 'envConnected', hideFromPalette: true, blockType: Scratch.BlockType.BOOLEAN, text: '温湿度センサーがつながっている' },
          { blockType: Scratch.BlockType.LABEL, text: 'NFC（Unit NFC）' },
          { blockType: Scratch.BlockType.BUTTON, text: '🔗 スイッチサイエンスで見る', func: 'linkNfc' },
          { opcode: 'whenNfcTouched', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: 'NFCにカードがかざされたとき' },
          { opcode: 'isNfcCard', blockType: Scratch.BlockType.BOOLEAN, text: 'NFCにカードがかざされている' },
          { opcode: 'nfcId', blockType: Scratch.BlockType.REPORTER, text: 'NFCのカードのID' },
          { opcode: 'nfcConnected', hideFromPalette: true, blockType: Scratch.BlockType.BOOLEAN, text: 'NFCがつながっている' },
          { blockType: Scratch.BlockType.LABEL, text: 'モーションセンサー（本体の AtomS3R）' },
          { blockType: Scratch.BlockType.BUTTON, text: '🔗 スイッチサイエンスで見る', func: 'linkAtom' },
          { opcode: 'whenTilted', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: '[DIR] に傾いたとき',
            arguments: { DIR: { type: A.STRING, menu: 'DIR', defaultValue: 'front' } } },
          { opcode: 'whenOrientation', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: '向きが [FACE] になったとき',
            arguments: { FACE: { type: A.STRING, menu: 'FACE', defaultValue: 'front' } } },
          { opcode: 'whenGesture', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: '[GESTURE] とき',
            arguments: { GESTURE: { type: A.STRING, menu: 'GESTURE', defaultValue: 'shake' } } },
          { opcode: 'isTilted', blockType: Scratch.BlockType.BOOLEAN, text: '[DIR] に傾いている',
            arguments: { DIR: { type: A.STRING, menu: 'DIR', defaultValue: 'front' } } },
          { opcode: 'isOrientation', blockType: Scratch.BlockType.BOOLEAN, text: '向きが [FACE]',
            arguments: { FACE: { type: A.STRING, menu: 'FACE', defaultValue: 'front' } } },
          { opcode: 'isGesture', blockType: Scratch.BlockType.BOOLEAN, text: '[GESTURE]',
            arguments: { GESTURE: { type: A.STRING, menu: 'GESTURE', defaultValue: 'shake' } } },
          { opcode: 'angle', blockType: Scratch.BlockType.REPORTER, text: '[AXIS] 角',
            arguments: { AXIS: { type: A.STRING, menu: 'AXIS', defaultValue: 'pitch' } } },
          { opcode: 'resetYaw', blockType: Scratch.BlockType.COMMAND, text: 'ヨー角を 0 に設定' },
          { blockType: Scratch.BlockType.LABEL, text: '方位センサー（本体の AtomS3R）' },
          { opcode: 'whenFacing', blockType: Scratch.BlockType.HAT, isEdgeActivated: true, text: '[DIR8] を向いたとき',
            arguments: { DIR8: { type: A.STRING, menu: 'DIR8', defaultValue: 'north' } } },
          { opcode: 'isFacing', blockType: Scratch.BlockType.BOOLEAN, text: '[DIR8] を向いている',
            arguments: { DIR8: { type: A.STRING, menu: 'DIR8', defaultValue: 'north' } } },
          { opcode: 'heading', blockType: Scratch.BlockType.REPORTER, text: '方角（度）' },
          { opcode: 'headingName', blockType: Scratch.BlockType.REPORTER, text: '方角の名前' },
          { opcode: 'calibrateCompass', blockType: Scratch.BlockType.COMMAND, text: '方位センサーを調整する（15 秒、本体を回す）' },
          { opcode: 'compassCalibrated', blockType: Scratch.BlockType.BOOLEAN, text: '方位センサーが調整済み' },
          { blockType: Scratch.BlockType.LABEL, text: '赤外線リモコン（本体の AtomS3R、送信のみ）' },
          { opcode: 'irNec', blockType: Scratch.BlockType.COMMAND, text: '赤外線 NEC：アドレス [ADDR] コマンド [CMD] を [TIMES] 回送る',
            arguments: { ADDR: { type: A.STRING, defaultValue: '0x00' }, CMD: { type: A.STRING, defaultValue: '0x45' }, TIMES: { type: A.NUMBER, defaultValue: 1 } } },
          { opcode: 'irAeha', blockType: Scratch.BlockType.COMMAND, text: '赤外線 家製協：データ [DATA] を [TIMES] 回送る',
            arguments: { DATA: { type: A.STRING, defaultValue: '02 20 80 00 3D BD' }, TIMES: { type: A.NUMBER, defaultValue: 1 } } },
          { opcode: 'irSony', blockType: Scratch.BlockType.COMMAND, text: '赤外線 SONY [BITS] ビット：コマンド [CMD] アドレス [ADDR] を [TIMES] 回送る',
            arguments: { BITS: { type: A.STRING, menu: 'IRBITS', defaultValue: '12' }, CMD: { type: A.STRING, defaultValue: '21' }, ADDR: { type: A.STRING, defaultValue: '1' }, TIMES: { type: A.NUMBER, defaultValue: 3 } } },
        ]),
        menus: {
          PORT: PORT_MENU,
          IRBITS: { acceptReporters: false, items: ['12', '15', '20'] },
          ENVQ: { acceptReporters: false, items: [{ text: '温度（℃）', value: 'temp' }, { text: '湿度（%）', value: 'humidity' }, { text: '気圧（hPa）', value: 'pressure' }] },
          DIR8: { acceptReporters: false, items: DIRS8.map((v, k) => ({ text: DIRS8_JA[k], value: v })) },
          DIR:  { acceptReporters: false, items: [{ text: '前', value: 'front' }, { text: '後ろ', value: 'back' }, { text: '左', value: 'left' }, { text: '右', value: 'right' }, { text: 'どれか', value: 'any' }] },
          FACE: { acceptReporters: false, items: [{ text: '前', value: 'front' }, { text: '後ろ', value: 'back' }, { text: '上', value: 'up' }, { text: '下', value: 'down' }, { text: '左側', value: 'left' }, { text: '右側', value: 'right' }] },
          GESTURE: { acceptReporters: false, items: [{ text: 'シェイクされた', value: 'shake' }, { text: 'タップされた', value: 'tap' }, { text: '落下した', value: 'fall' }] },
          AXIS: { acceptReporters: false, items: [{ text: 'ピッチ', value: 'pitch' }, { text: 'ロール', value: 'roll' }, { text: 'ヨー', value: 'yaw' }] },
          CMP:  { acceptReporters: false, items: [{ text: 'より近い', value: 'closer' }, { text: 'より遠い', value: 'farther' }, { text: 'ちょうど', value: 'exactly' }] },
          UNIT: { acceptReporters: false, items: [{ text: 'cm', value: 'cm' }, { text: 'mm', value: 'mm' }, { text: '%', value: 'pct' }, { text: 'インチ', value: 'inch' }] },
          COLOR: { acceptReporters: true, items: ['赤', 'ピンク', '黄', '緑', '青緑', '水色', '青', '紫', '白', '灰色', '黒', 'なし'] },
          RCMP: { acceptReporters: false, items: ['<', '=', '>'] },
          JDIR: { acceptReporters: false, items: [{ text: '上', value: 'up' }, { text: '下', value: 'down' }, { text: '左', value: 'left' }, { text: '右', value: 'right' }, { text: 'どれか', value: 'any' }] },
          JAXIS: { acceptReporters: false, items: [{ text: '左右の値（x）', value: 'x' }, { text: '上下の値（y）', value: 'y' }] },
          CH:   { acceptReporters: false, items: [{ text: '赤', value: 'r' }, { text: '緑', value: 'g' }, { text: '青', value: 'b' }, { text: '明るさ', value: 'clear' }] },
        },
      };
    }

    portDevice(args) {
      const p = portIndex(args.PORT), names = [];
      if (link.distance(p)) names.push('距離センサー');
      if (link.colorState(p)) names.push('カラーセンサー');
      if (link.joystick(p)) names.push('ジョイスティック');
      if (link.keyState(p)) names.push('キースイッチ・リミットスイッチ');
      if (link.envState(p)) names.push('温湿度センサー');
      if (link.nfcState(p)) names.push('NFC');   // 線の作りが同じで見分けられない
      return say(names.join('・') || 'なし');
    }
    whenDistance(args) { return compare(portIndex(args.PORT), args.CMP, args.VALUE, args.UNIT); }
    isDistance(args) { return compare(portIndex(args.PORT), args.CMP, args.VALUE, args.UNIT); }
    distance(args) { return distIn(portIndex(args.PORT), args.UNIT); }
    detected(args) { const x = link.distance(portIndex(args.PORT)); return !!(x && x.valid); }
    sensorConnected(args) { return !!link.distance(portIndex(args.PORT)); }

    colorNameRaw(args) { const c = link.colorState(portIndex(args && args.PORT)); return c ? COLOR_NAMES[c.code] || 'なし' : 'なし'; }
    colorName(args) { return say(this.colorNameRaw(args)); }
    isColor(args) { const a = String(args.COLOR), r = this.colorNameRaw(args); return a === r || a === toKana(r); }
    whenColor(args) { return this.isColor(args); }
    reflect(args) { const c = link.colorState(portIndex(args && args.PORT)); return c ? c.reflect : 0; }
    reflectCompare(args) {
      const v = this.reflect(args), t = Number(args.VALUE) || 0;
      return args.CMP === '<' ? v < t : args.CMP === '>' ? v > t : v === t;
    }
    rawValue(args) { const c = link.colorState(portIndex(args.PORT)); return c ? (c[args.CH] ?? 0) : 0; }
    colorConnected(args) { return !!link.colorState(portIndex(args.PORT)); }
    // 白い紙にセンサーを向けて実行: その白を基準に色と反射光（白 = 100%）を決める。ハブに保存される
    // センサーの前に色のブロックを置いて実行: その読み取りを「この色」として覚える（ハブに保存、全部のポートで共通）。
    // 「白を合わせる」ブロックは 2026-11-24 にやめた（白も「白」として覚えれば足りる。ハブの命令 0x45 は残してある）
    // 2 色以上覚えると、覚えた色の中からいちばん近い色を答える
    async learnColor(args) {
      const code = COLOR_NAMES.indexOf(String(args.COLOR));
      if (code <= 0) { console.warn('[KUMU HUB] 覚えられる色ではありません: ' + args.COLOR); return; }
      const r = await link.send(OP.COLOR_LEARN, [0, code]);   // 覚えた色はポート共通（つながっているカラーセンサーで読む）
      if (r.status === 0x84) console.warn('[KUMU HUB] このハブのファームは色を覚える機能に対応していません（0.15.0 以上が必要）');
      else if (r.status !== ST.ACCEPTED) console.warn('[KUMU HUB] 色を覚えられませんでした（カラーセンサーがない、または何も置いていない）');
    }
    async forgetColors() { await link.send(OP.COLOR_LEARN, [0, 0xFF]); }
    async calibrateColor(args) {
      const r = await link.send(OP.COLOR_CAL, [portIndex(args.PORT)]);
      if (r.status === 0x84) console.warn('[KUMU HUB] このハブのファームは白合わせに対応していません（0.14.0 以上が必要）');
      else if (r.status !== ST.ACCEPTED) console.warn('[KUMU HUB] 白を合わせられませんでした（カラーセンサーがない、または暗すぎる）');
    }

    whenJoyDir(args) { return joyDir(portIndex(args.PORT), args.JDIR); }
    isJoyDir(args) { return joyDir(portIndex(args.PORT), args.JDIR); }
    whenJoyReleased(args) { return joyDir(portIndex(args.PORT), 'center'); }
    whenJoyButton(args) { return this.isJoyButton(args); }

    // 商品ページ（スイッチサイエンス）を新しいタブで開く
    linkDistance() { openShop(SHOP.distance); }
    linkColor() { openShop(SHOP.color); }
    linkJoystick() { openShop(SHOP.joystick); }
    linkAtom() { openShop(SHOP.atom); }
    linkKey() { openShop(SHOP.key); }
    linkLimit() { openShop(SHOP.limit); }
    linkEnv() { openShop(SHOP.env); }
    linkNfc() { openShop(SHOP.nfc); }
    whenNfcTouched(args) { const n = link.nfcState(portIndex(args.PORT)); return !!n && Date.now() - n.touchAt < NFC_HAT_MS; }
    isNfcCard(args) { const n = link.nfcState(portIndex(args.PORT)); return !!n && n.card; }
    // カードの ID（16 進の文字。NFC-A は UID、交通系 IC など FeliCa は IDm）。かざしていなければ空
    nfcId(args) { const n = link.nfcState(portIndex(args.PORT)); return n && n.card ? n.id : ''; }
    nfcConnected(args) { return !!link.nfcState(portIndex(args.PORT)); }
    envValue(args) { const e = link.envState(portIndex(args.PORT)); return e ? envPick(e, args.ENVQ) : 0; }
    isEnv(args) {
      const e = link.envState(portIndex(args.PORT));
      if (!e) return false;
      const v = envPick(e, args.ENVQ), t = Number(args.VALUE) || 0;
      return args.RCMP === '<' ? v < t : args.RCMP === '>' ? v > t : Math.abs(v - t) < 0.05;
    }
    whenEnv(args) { return this.isEnv(args); }
    envConnected(args) { return !!link.envState(portIndex(args.PORT)); }
    whenLimitPressed(args) { return this.whenKeyPressed(args); }
    whenLimitReleased(args) { return this.whenKeyReleased(args); }
    isLimitPressed(args) { return this.isKeyPressed(args); }
    limitConnected(args) { return this.keyConnected(args); }
    whenKeyPressed(args) { const k = link.keyState(portIndex(args.PORT)); return !!k && Date.now() - k.pressAt < KEY_HAT_MS; }
    whenKeyReleased(args) { const k = link.keyState(portIndex(args.PORT)); return !!k && !k.pressed; }
    isKeyPressed(args) { const k = link.keyState(portIndex(args.PORT)); return !!k && k.pressed; }
    keyConnected(args) { return !!link.keyState(portIndex(args.PORT)); }
    isJoyButton(args) { const j = link.joystick(portIndex(args.PORT)); return !!j && j.button; }
    joyValue(args) { const j = link.joystick(portIndex(args.PORT)); return j ? (args.JAXIS === 'y' ? j.y : j.x) : 0; }
    joyConnected(args) { return !!link.joystick(portIndex(args.PORT)); }

    whenTilted(args) { return isTilted(args.DIR); }
    whenOrientation(args) { return isOrientation(args.FACE); }
    whenGesture(args) { return gestureWithin(args.GESTURE, GESTURE_HAT_MS); }
    isTilted(args) { return isTilted(args.DIR); }
    isOrientation(args) { return isOrientation(args.FACE); }
    isGesture(args) { return gestureWithin(args.GESTURE, GESTURE_BOOL_MS); }
    angle(args) { return angle(args.AXIS); }
    // 赤外線: ハブの命令 IR_SEND [形式 1=NEC 2=家製協 3=SONY][回数] + 形式ごとの値（ファーム 0.18.0〜）
    async _ir(bytes) {
      const r = await link.send(OP.IR_SEND, bytes);
      if (r.status === 0x84) console.warn('[KUMU HUB] このハブのファームは赤外線に対応していません（0.18.0 以上が必要）');
      else if (r.status === 0x87) console.warn('[KUMU HUB] 赤外線: 値の形が違います');
      else if (r.status === 0x88) console.warn('[KUMU HUB] 赤外線: 送るものが多すぎます（少し待ってから送ってください）');
    }
    irNec(args) {
      const a = irNum(args.ADDR, 0, 0xFFFF), c = irNum(args.CMD, 0, 0xFF);
      return this._ir([1, irTimes(args.TIMES), a & 0xFF, a >> 8, c]);
    }
    irAeha(args) {
      const d = irHexBytes(args.DATA);
      if (!d.length || d.length > 32) { console.warn('[KUMU HUB] 赤外線 家製協: データは 16 進で 1〜32 バイト（例 02 20 80 00 3D BD）'); return; }
      return this._ir([2, irTimes(args.TIMES), ...d]);
    }
    irSony(args) {
      const bits = [12, 15, 20].includes(Number(args.BITS)) ? Number(args.BITS) : 12;
      const c = irNum(args.CMD, 0, 0x7F), a = irNum(args.ADDR, 0, 0x1FFF);
      return this._ir([3, irTimes(args.TIMES), bits, c, a & 0xFF, a >> 8]);
    }
    async resetYaw() {
      await link.send(OP.RESET_YAW, [0, 0]);
      if (link.imu) link.imu.yaw = 0;   // 次のテレメトリを待たずに 0 を返す
    }

    whenFacing(args) { return facing(args.DIR8); }
    isFacing(args) { return facing(args.DIR8); }
    heading() { const c = link.heading(); return c ? Math.round(c.heading) % 360 : -1; }   // 方位なしは -1
    headingName() { const c = link.heading(); return c ? say(DIRS8_JA[dirIndex(c.heading)]) : ''; }
    compassCalibrated() { const c = link.heading(); return !!c && c.calibrated; }
    async calibrateCompass() {
      if (!link.heading()) return;
      const r = await link.send(OP.MAG_CAL);
      if (r.status !== 1) return;
      // 調整が始まる → 終わるまで待つ（最大 25 秒）
      const t0 = Date.now();
      await new Promise(resolve => {
        const tick = () => {
          const c = link.heading();
          const elapsed = Date.now() - t0;
          if (!c || elapsed > 25000 || (elapsed > 1000 && !c.calibrating)) resolve();
          else setTimeout(tick, 100);
        };
        tick();
      });
    }
  }

  // =========================================================================
  // 「ハブに書き込む」― プロジェクトのブロックを、ハブで動く形（バイトコード）に変えて送る
  //   形・命令はファームの evprime_ui/progvm.h と同じ。片方を変えたら両方そろえること
  //   ハブで動くのは: イベント（旗・メッセージ）、制御、演算、変数、リスト、自作ブロック、センサー、サーボ、DC、画面・音・ボタン、ハブ通信など
  //   動き・見た目・PC の音などは書き込めない → 一覧を出して止める
  // =========================================================================
  const HUB_OP = {
    PUSH_NUM: 0x01, PUSH_STR: 0x02, GET_VAR: 0x03, SET_VAR: 0x04, CHG_VAR: 0x05, POP: 0x06,
    JMP: 0x10, JZ: 0x11, JNZ: 0x12, YIELD: 0x13, WAIT: 0x14, REP_INIT: 0x15, REP_NEXT: 0x16, END: 0x17,
    STOP_ALL: 0x18, STOP_OTHERS: 0x19, BCAST: 0x1A, BCAST_WAIT: 0x1B, PRED_END: 0x1C, TIMER: 0x1D, TIMER_RESET: 0x1E,
    ADD: 0x20, SUB: 0x21, MUL: 0x22, DIV: 0x23, MOD: 0x24, LT: 0x25, GT: 0x26, EQ: 0x27, AND: 0x28, OR: 0x29, NOT: 0x2A,
    JOIN: 0x2B, LETTER: 0x2C, LENGTH: 0x2D, CONTAINS: 0x2E, ROUND: 0x2F, MATHOP: 0x30, RANDOM: 0x31, CALL: 0x40,
  };
  const HAT = { FLAG: 1, BCAST: 2, NET: 3, EDGE: 4 };
  // 拡張のブロック → ハブの関数（progvm.cpp の Fn）。edge = 条件のハット、konst = 決まった引数
  const HUB_FN = {
    evprimedistance_distance: { fn: 1, args: ['PORT', 'UNIT'] },
    evprimedistance_isDistance: { fn: 2, args: ['PORT', 'CMP', 'VALUE', 'UNIT'] },
    evprimedistance_whenDistance: { fn: 2, args: ['PORT', 'CMP', 'VALUE', 'UNIT'], edge: true },
    evprimedistance_detected: { fn: 3, args: ['PORT'] },
    evprimedistance_sensorConnected: { fn: 4, args: ['PORT'] },
    evprimedistance_whenJoyDir: { fn: 10, args: ['PORT', 'JDIR'], edge: true },
    evprimedistance_isJoyDir: { fn: 10, args: ['PORT', 'JDIR'] },
    evprimedistance_whenJoyReleased: { fn: 10, args: ['PORT'], tail: ['center'], edge: true },
    evprimedistance_portDevice: { fn: 61, args: ['PORT'] },
    evprimedistance_irNec: { fn: 90, args: ['ADDR', 'CMD', 'TIMES'], cmd: true },
    evprimedistance_irAeha: { fn: 91, args: ['DATA', 'TIMES'], cmd: true },
    evprimedistance_irSony: { fn: 92, args: ['BITS', 'CMD', 'ADDR', 'TIMES'], cmd: true },
    evprimedisplay_setJoyLed: { fn: 60, args: ['PORT', 'COLOR'], cmd: true },
    evprimedisplay_setKeyLed: { fn: 60, args: ['PORT', 'COLOR'], cmd: true },
    evprimedisplay_keyLedOff: { fn: 60, args: ['PORT'], tail: ['#000000'], cmd: true },
    evprimedistance_isKeyPressed: { fn: 62, args: ['PORT'] },
    evprimedistance_whenKeyPressed: { fn: 63, args: ['PORT'], edge: true },
    evprimedistance_whenKeyReleased: { fn: 64, args: ['PORT'], edge: true },
    evprimedistance_keyConnected: { fn: 65, args: ['PORT'] },
    evprimedistance_isLimitPressed: { fn: 62, args: ['PORT'] },
    evprimedistance_whenLimitPressed: { fn: 63, args: ['PORT'], edge: true },
    evprimedistance_whenLimitReleased: { fn: 64, args: ['PORT'], edge: true },
    evprimedistance_limitConnected: { fn: 65, args: ['PORT'] },
    evprimedistance_envValue: { fn: 66, args: ['PORT', 'ENVQ'] },
    evprimedistance_isEnv: { fn: 67, args: ['PORT', 'ENVQ', 'RCMP', 'VALUE'] },
    evprimedistance_whenEnv: { fn: 67, args: ['PORT', 'ENVQ', 'RCMP', 'VALUE'], edge: true },
    evprimedistance_envConnected: { fn: 68, args: ['PORT'] },
    evprimedistance_colorName: { fn: 73, args: ['PORT'] },
    evprimedistance_isColor: { fn: 74, args: ['PORT', 'COLOR'] },
    evprimedistance_whenColor: { fn: 74, args: ['PORT', 'COLOR'], edge: true },
    evprimedistance_reflect: { fn: 75, args: ['PORT'] },
    evprimedistance_reflectCompare: { fn: 76, args: ['PORT', 'CMP', 'VALUE'] },
    evprimedistance_rawValue: { fn: 77, args: ['PORT', 'CH'] },
    evprimedistance_colorConnected: { fn: 78, args: ['PORT'] },
    evprimedistance_calibrateColor: { fn: 79, args: ['PORT'], cmd: true },
    evprimedistance_learnColor: { fn: 80, args: ['COLOR'], cmd: true },   // ポートなし（全部のポートで共通）
    evprimedistance_forgetColors: { fn: 80, args: [], tail: ['__clear__'], cmd: true },
    evprimedistance_isNfcCard: { fn: 69, args: ['PORT'] },
    evprimedistance_whenNfcTouched: { fn: 70, args: ['PORT'], edge: true },
    evprimedistance_nfcId: { fn: 71, args: ['PORT'] },
    evprimedistance_nfcConnected: { fn: 72, args: ['PORT'] },
    evprimedisplay_joyLedOff: { fn: 60, args: ['PORT'], tail: ['#000000'], cmd: true },
    evprimedistance_whenJoyButton: { fn: 11, args: ['PORT'], edge: true },
    evprimedistance_isJoyButton: { fn: 11, args: ['PORT'] },
    evprimedistance_joyValue: { fn: 12, args: ['PORT', 'JAXIS'] },
    evprimedistance_joyConnected: { fn: 13, args: ['PORT'] },
    evprimedistance_whenTilted: { fn: 20, args: ['DIR'], edge: true },
    evprimedistance_isTilted: { fn: 20, args: ['DIR'] },
    evprimedistance_whenOrientation: { fn: 21, args: ['FACE'], edge: true },
    evprimedistance_isOrientation: { fn: 21, args: ['FACE'] },
    evprimedistance_whenGesture: { fn: 22, args: ['GESTURE'], edge: true },
    evprimedistance_isGesture: { fn: 23, args: ['GESTURE'] },
    evprimedistance_angle: { fn: 24, args: ['AXIS'] },
    evprimedistance_resetYaw: { fn: 25, args: [], cmd: true },
    evprimedistance_whenFacing: { fn: 30, args: ['DIR8'], edge: true },
    evprimedistance_isFacing: { fn: 30, args: ['DIR8'] },
    evprimedistance_heading: { fn: 31, args: [] },
    evprimedistance_headingName: { fn: 32, args: [] },
    evprimedistance_compassCalibrated: { fn: 33, args: [] },
    evprimedistance_calibrateCompass: { fn: 34, args: [], cmd: true },
    evprimecomm_setHubId: { fn: 40, args: ['ID'], cmd: true },
    evprimecomm_hubId: { fn: 41, args: [] },
    evprimecomm_netStart: { fn: 42, args: ['NET'], cmd: true },
    evprimecomm_netJoin: { fn: 43, args: ['NET'], cmd: true },
    evprimecomm_netLeave: { fn: 44, args: ['NET'], cmd: true },
    evprimecomm_netConnected: { fn: 45, args: ['NET'] },
    evprimecomm_netCount: { fn: 46, args: ['NET'] },
    evprimecomm_netSendTo: { fn: 47, args: ['NET', 'TO', 'VALUE'], cmd: true },
    evprimecomm_netSendAll: { fn: 48, args: ['NET', 'VALUE'], cmd: true },
    evprimecomm_receivedValue: { fn: 49, args: [] },
    evprimecomm_senderId: { fn: 50, args: [] },
    evprimehub_hubName: { fn: 51, args: [] },
    evprimehub_isConnected: { fn: 53, args: [] },
    // DC モーター（kumu_io.h）。after = 秒待ってから止める
    evprimedc_start: { fn: 130, args: ['PORT', 'DIR'], cmd: true },
    evprimedc_runFor: { fn: 130, args: ['PORT', 'DIR'], cmd: true, after: { wait: 'SEC', fn: 131, args: ['PORT'], tail: ['brake'] } },
    evprimedc_stop: { fn: 131, args: ['PORT', 'MODE'], cmd: true },
    evprimedc_setPower: { fn: 132, args: ['PORT', 'N'], cmd: true },
    evprimedc_power: { fn: 133, args: ['PORT'] },
    evprimedc_startPair: { fn: 134, args: ['L', 'R'], cmd: true },
    evprimedc_runPairFor: { fn: 134, args: ['L', 'R'], cmd: true, after: { wait: 'SEC', fn: 131, args: [], tail: ['0', 'brake'] } },
    evprimedc_stopPair: { fn: 131, args: ['MODE'], head: ['0'], cmd: true },
    // 音（sound.h）。after.wait だけ = 鳴らしたあと秒だけ待つ
    evprimesound_beepFor: { fn: 150, args: ['NOTE', 'SEC'], cmd: true, after: { wait: 'SEC' } },
    evprimesound_beep: { fn: 150, args: ['NOTE'], tail: ['0'], cmd: true },
    evprimesound_stopSound: { fn: 151, args: [], cmd: true },
    evprimesound_setVolume: { fn: 152, args: ['N'], cmd: true },
    evprimesound_volume: { fn: 153, args: [] },
    evprimesound_playEffect: { fn: 154, args: ['SFX'], cmd: true },
    // 本体のボタン
    evprimebutton_whenButton: { fn: 140, args: ['BTN', 'EVENT'], edge: true },
    evprimebutton_isButton: { fn: 140, args: ['BTN', 'EVENT'] },
    evprimebutton_pressCount: { fn: 141, args: ['BTN'] },
    // 本体の画面・LED（kumu_screen.h の番号 + 100）
    evprimedisplay_showRow: { fn: 102, args: ['ROW', 'TEXT'], cmd: true },
    evprimedisplay_setTextSize: { fn: 104, args: ['ROW', 'SIZE'], cmd: true },
    evprimedisplay_setAlign: { fn: 105, args: ['ROW', 'ALIGN'], cmd: true },
    evprimedisplay_setTextColor: { fn: 106, args: ['ROW', 'COLOR'], cmd: true },
    evprimedisplay_clearRow: { fn: 103, args: ['ROW'], cmd: true },
    evprimedisplay_showBig: { fn: 107, args: ['TEXT'], cmd: true },
    evprimedisplay_graphAdd: { fn: 108, args: ['G', 'V'], cmd: true },
    evprimedisplay_graphRange: { fn: 109, args: ['MIN', 'MAX'], cmd: true },
    evprimedisplay_graphColor: { fn: 110, args: ['G', 'COLOR'], cmd: true },
    evprimedisplay_graphClear: { fn: 111, args: [], cmd: true },
    evprimedisplay_meter: { fn: 112, args: ['V'], cmd: true },
    evprimedisplay_meterRange: { fn: 113, args: ['MIN', 'MAX'], cmd: true },
    evprimedisplay_meterColor: { fn: 114, args: ['COLOR'], cmd: true },
    evprimedisplay_face: { fn: 115, args: ['FACE'], cmd: true },
    evprimedisplay_eyeColor: { fn: 116, args: ['COLOR'], cmd: true },
    evprimedisplay_setBg: { fn: 101, args: ['COLOR'], cmd: true },
    evprimedisplay_clear: { fn: 117, args: [], cmd: true },
    evprimedisplay_setBrightness: { fn: 118, args: ['N'], cmd: true },
    evprimedisplay_screenReset: { fn: 121, args: [], cmd: true },
    evprimedisplay_setLed: { fn: 119, args: ['LED', 'COLOR'], cmd: true },
    evprimedisplay_ledOff: { fn: 119, args: ['LED'], tail: ['#000000'], cmd: true },
    evprimedisplay_ledReset: { fn: 120, args: [], cmd: true },
    evprimedisplay_showText: { fn: 107, args: ['TEXT'], cmd: true },
    evprimedisplay_showIcon: { fn: 115, args: ['ICON'], cmd: true },
    // サーボ（progvm.cpp の FN_SV_*）。スピード・止め方・相対位置はハブが覚える（パソコンで動かすときと同じ既定値）
    evprime_runFor: { fn: 160, args: ['ID', 'DIR', 'VALUE', 'UNIT'], cmd: true },
    evprime_goToPosition: { fn: 161, args: ['ID', 'PATH', 'POS'], cmd: true },
    evprime_startRun: { fn: 162, args: ['ID', 'DIR'], cmd: true },
    evprime_stopMotor: { fn: 163, args: ['ID'], cmd: true },
    evprime_setSpeed: { fn: 164, args: ['ID', 'SPEED'], cmd: true },
    evprime_position: { fn: 165, args: ['ID'] },
    evprime_speed: { fn: 166, args: ['ID'] },
    evprime_goToRelative: { fn: 167, args: ['ID', 'SPEED', 'POS'], cmd: true },
    evprime_setRelative: { fn: 168, args: ['ID', 'POS'], cmd: true },
    evprime_relative: { fn: 169, args: ['ID'] },
    evprime_startPower: { fn: 170, args: ['ID', 'POWER'], cmd: true },
    evprime_power: { fn: 171, args: ['ID'] },
    evprime_setStopMode: { fn: 172, args: ['ID', 'MODE'], cmd: true },
    evprime_setAccel: { fn: 173, args: ['ID', 'ACC'], cmd: true },
    // サーボ走行（左右ペア）
    evprimedrive_setPair: { fn: 175, args: ['L', 'R'], cmd: true },
    evprimedrive_setDriveSpeed: { fn: 176, args: ['SPEED'], cmd: true },
    evprimedrive_moveFor: { fn: 177, args: ['MDIR', 'VALUE', 'UNIT'], cmd: true },
    evprimedrive_startMove: { fn: 178, args: ['MDIR'], cmd: true },
    evprimedrive_steerFor: { fn: 179, args: ['STEER', 'VALUE', 'UNIT'], cmd: true },
    evprimedrive_startSteer: { fn: 180, args: ['STEER'], cmd: true },
    evprimedrive_stopMove: { fn: 181, args: [], cmd: true },
    evprimedrive_startTank: { fn: 182, args: ['L', 'R'], cmd: true },
    evprimedrive_setDriveStopMode: { fn: 183, args: ['MODE'], cmd: true },
    evprimedrive_setDriveAccel: { fn: 184, args: ['ACC'], cmd: true },
    // 緊急停止など（KUMU HUB）
    evprimehub_whenFault: { fn: 185, args: ['ID'], edge: true },
    evprimehub_isFault: { fn: 185, args: ['ID'] },
    evprimehub_faultReason: { fn: 186, args: ['ID'] },
    evprimehub_anyFault: { fn: 187, args: [] },
    evprimehub_resetFault: { fn: 188, args: ['ID'], cmd: true },
    evprimehub_resetAll: { fn: 189, args: [], cmd: true },
    evprimehub_connectedIds: { fn: 190, args: [] },
    evprimehub_relaxServo: { fn: 191, args: ['ID'], cmd: true },
  };
  // リスト（progvm.h の 0x50〜）
  const LIST_OP = { ADD: 0x50, DEL: 0x51, CLEAR: 0x52, INSERT: 0x53, REPLACE: 0x54, ITEM: 0x55, INDEXOF: 0x56, LEN: 0x57, CONTAINS: 0x58, CONTENTS: 0x59 };
  const PROC_OP = { PCALL: 0x60, PRET: 0x61, ARG: 0x62 };
  const BINOPS = {
    operator_add: ['NUM1', 'NUM2', 'ADD'], operator_subtract: ['NUM1', 'NUM2', 'SUB'], operator_multiply: ['NUM1', 'NUM2', 'MUL'],
    operator_divide: ['NUM1', 'NUM2', 'DIV'], operator_mod: ['NUM1', 'NUM2', 'MOD'],
    operator_lt: ['OPERAND1', 'OPERAND2', 'LT'], operator_gt: ['OPERAND1', 'OPERAND2', 'GT'], operator_equals: ['OPERAND1', 'OPERAND2', 'EQ'],
    operator_and: ['OPERAND1', 'OPERAND2', 'AND'], operator_or: ['OPERAND1', 'OPERAND2', 'OR'],
    operator_join: ['STRING1', 'STRING2', 'JOIN'], operator_letter_of: ['LETTER', 'STRING', 'LETTER'],
    operator_contains: ['STRING1', 'STRING2', 'CONTAINS'], operator_random: ['FROM', 'TO', 'RANDOM'],
  };
  const MATHOPS = ['abs', 'floor', 'ceiling', 'sqrt', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'ln', 'log', 'e ^', '10 ^'];
  // 書き込めないブロックの説明（カテゴリ）
  function blockKind(op) {
    const p = op.split('_')[0];
    return ({ motion: '動き', looks: '見た目', sound: (location.protocol === 'kumu:' || localStorage.getItem('kumuIpad') === '1') ? '音（iPad）' : '音（PC）', pen: 'ペン', music: '音楽', videoSensing: 'ビデオ',
      sensing: (location.protocol === 'kumu:' || localStorage.getItem('kumuIpad') === '1') ? '調べる（iPad）' : '調べる（PC）', data: 'リスト', procedures: 'ブロック定義', evprime: 'サーボモーター', evprimedrive: 'サーボ走行',
      evprimedc: 'DCモーター', evprimedisplay: '画面・LED', evprimesound: '音', evprimebutton: 'ボタン' })[p] || p;
  }

  function compileProject(vm) {
    const errors = new Map();   // 説明 → 回数
    const bad = (op, why) => { const k = why || `「${blockKind(op)}」のブロック（${op}）`; errors.set(k, (errors.get(k) || 0) + 1); };
    const strs = [], strIdx = new Map();
    const str = s => { s = String(s); if (!strIdx.has(s)) { strIdx.set(s, strs.length); strs.push(s); } return strIdx.get(s); };
    const vars = [], varIdx = new Map();
    const lists = [], listIdx = new Map();
    const code = [];
    const u8 = v => code.push(v & 0xFF);
    const u16 = v => { u8(v); u8(v >> 8); };
    const u32 = v => { u8(v); u8(v >>> 8); u8(v >>> 16); u8(v >>> 24); };
    const f64 = v => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v, true); code.push(...b); };
    const op = name => u8(HUB_OP[name]);
    const hole = () => { const at = code.length; u32(0); return at; };
    const patch = (at, v) => { code[at] = v & 0xFF; code[at + 1] = (v >>> 8) & 0xFF; code[at + 2] = (v >>> 16) & 0xFF; code[at + 3] = (v >>> 24) & 0xFF; };
    const pushNum = n => { op('PUSH_NUM'); f64(n); };
    const pushStr = s => { op('PUSH_STR'); u16(str(s)); };
    const hats = [];

    for (const target of vm.runtime.targets) {
      if (!target.isOriginal) continue;
      const B = target.blocks._blocks;
      const varIndex = (field) => {
        const id = field.id;
        if (!varIdx.has(id)) {
          const v = target.lookupVariableById ? target.lookupVariableById(id) : null;
          varIdx.set(id, vars.length);
          vars.push(v ? v.value : 0);
        }
        return varIdx.get(id);
      };
      const listIndex = (field) => {
        const id = field.id;
        if (!listIdx.has(id)) {
          const v = target.lookupVariableById ? target.lookupVariableById(id) : null;
          listIdx.set(id, lists.length);
          lists.push(v && Array.isArray(v.value) ? v.value.slice() : []);
        }
        return listIdx.get(id);
      };
      const listOp = (name, b) => { u8(LIST_OP[name]); u16(listIndex(b.fields.LIST)); };
      // 自作ブロック: このスプライトの定義（proccode → {def, names, at}）と、呼び出しの穴
      const procs = new Map(), procCalls = [];
      let procArgs = null;   // 定義の中を変換しているときの引数の名前
      const protoOf = def => { const inp = def.inputs && def.inputs.custom_block; return inp && B[inp.block]; };
      const parseJson = v => { try { return JSON.parse(v || '[]'); } catch (e) { return []; } };
      // 引数の値（フィールドか入力）を積む
      const arg = (b, name) => {
        if (b.fields && b.fields[name]) { pushStr(b.fields[name].value); return; }
        const inp = b.inputs && b.inputs[name];
        if (!inp || !inp.block) { pushStr(''); return; }
        expr(inp.block);
      };
      const constArg = (b, name) => {   // 決まった文字でないといけない引数（ハットのネット名など）
        if (b.fields && b.fields[name]) return String(b.fields[name].value);
        const inp = b.inputs && b.inputs[name];
        const s = inp && B[inp.block];
        if (s && s.shadow) { const f = Object.values(s.fields)[0]; return f ? String(f.value) : ''; }
        return null;
      };
      const expr = id => {
        const b = B[id];
        if (!b) { pushStr(''); return; }
        switch (b.opcode) {
          case 'math_number': case 'math_positive_number': case 'math_whole_number': case 'math_integer': case 'math_angle': {
            const v = b.fields.NUM.value, n = Number(v);
            if (String(v).trim() !== '' && Number.isFinite(n)) pushNum(n); else pushStr(v);
            return;
          }
          case 'text': pushStr(b.fields.TEXT.value); return;
          case 'colour_picker': pushStr(b.fields.COLOUR.value); return;
          case 'note': pushNum(Number(b.fields.NOTE.value) || 60); return;   // ビープ音の音（鍵盤）
          case 'event_broadcast_menu': pushStr(b.fields.BROADCAST_OPTION.value); return;
          case 'data_variable': op('GET_VAR'); u16(varIndex(b.fields.VARIABLE)); return;
          case 'sensing_timer': op('TIMER'); return;
          case 'data_listcontents': listOp('CONTENTS', b); return;
          case 'data_itemoflist': arg(b, 'INDEX'); listOp('ITEM', b); return;
          case 'data_itemnumoflist': arg(b, 'ITEM'); listOp('INDEXOF', b); return;
          case 'data_lengthoflist': listOp('LEN', b); return;
          case 'data_listcontainsitem': arg(b, 'ITEM'); listOp('CONTAINS', b); return;
          case 'argument_reporter_string_number': case 'argument_reporter_boolean': {
            const k = procArgs ? procArgs.indexOf(b.fields.VALUE.value) : -1;
            if (k < 0) { pushNum(0); return; }   // 定義の外（Scratch と同じく 0）
            u8(PROC_OP.ARG); u8(k); return;
          }
          case 'operator_not': arg(b, 'OPERAND'); op('NOT'); return;
          case 'operator_length': arg(b, 'STRING'); op('LENGTH'); return;
          case 'operator_round': arg(b, 'NUM'); op('ROUND'); return;
          case 'operator_mathop': {
            arg(b, 'NUM'); op('MATHOP'); u8(Math.max(0, MATHOPS.indexOf(b.fields.OPERATOR.value))); return;
          }
        }
        if (BINOPS[b.opcode]) { const [a1, a2, o] = BINOPS[b.opcode]; arg(b, a1); arg(b, a2); op(o); return; }
        if (/_menu_/.test(b.opcode) && b.shadow) { const f = Object.values(b.fields)[0]; pushStr(f ? f.value : ''); return; }
        const h = HUB_FN[b.opcode];
        if (h && !h.cmd && !h.edge) { callFn(b, h); return; }
        bad(b.opcode); pushStr('');
      };
      // 引数（＋決まった引数 tail）を積んで呼ぶ
      const callFn = (b, h) => {
        for (const k of (h.head || [])) pushStr(k);
        for (const a of h.args) arg(b, a);
        for (const k of (h.tail || [])) pushStr(k);
        op('CALL'); u8(h.fn); u8((h.head || []).length + h.args.length + (h.tail || []).length);
        // 「… 秒動かす」: 待ってから止める
        if (h.after) { arg(b, h.after.wait); op('WAIT'); if (h.after.fn) callFn(b, h.after); }
      };
      const cond = (b, name) => { const inp = b.inputs && b.inputs[name]; if (inp && inp.block) expr(inp.block); else pushNum(0); };
      const stack = id => { while (id) { const b = B[id]; if (!b) return; stmt(b); id = b.next; } };
      const sub = (b, name) => { const inp = b.inputs && b.inputs[name]; if (inp && inp.block) stack(inp.block); };
      const loopTail = top => { op('YIELD'); op('JMP'); u32(top); };
      const stmt = b => {
        switch (b.opcode) {
          case 'control_wait': arg(b, 'DURATION'); op('WAIT'); return;
          case 'control_repeat': {
            arg(b, 'TIMES'); op('REP_INIT');
            const top = code.length; op('REP_NEXT'); const out = hole();
            sub(b, 'SUBSTACK'); loopTail(top); patch(out, code.length); return;
          }
          case 'control_forever': { const top = code.length; sub(b, 'SUBSTACK'); loopTail(top); return; }
          case 'control_if': { cond(b, 'CONDITION'); op('JZ'); const out = hole(); sub(b, 'SUBSTACK'); patch(out, code.length); return; }
          case 'control_if_else': {
            cond(b, 'CONDITION'); op('JZ'); const els = hole(); sub(b, 'SUBSTACK');
            op('JMP'); const out = hole(); patch(els, code.length); sub(b, 'SUBSTACK2'); patch(out, code.length); return;
          }
          case 'control_wait_until': {
            const top = code.length; cond(b, 'CONDITION'); op('JNZ'); const out = hole(); loopTail(top); patch(out, code.length); return;
          }
          case 'control_repeat_until': {
            const top = code.length; cond(b, 'CONDITION'); op('JNZ'); const out = hole(); sub(b, 'SUBSTACK'); loopTail(top); patch(out, code.length); return;
          }
          case 'control_while': {
            const top = code.length; cond(b, 'CONDITION'); op('JZ'); const out = hole(); sub(b, 'SUBSTACK'); loopTail(top); patch(out, code.length); return;
          }
          case 'control_stop': {
            const o = b.fields.STOP_OPTION.value;
            if (o === 'this script' && procArgs) { u8(PROC_OP.PRET); return; }   // 自作ブロックの中: そのブロックから戻る（Scratch と同じ）
            op(o === 'all' ? 'STOP_ALL' : o === 'this script' ? 'END' : 'STOP_OTHERS'); return;
          }
          case 'data_addtolist': arg(b, 'ITEM'); listOp('ADD', b); return;
          case 'data_deleteoflist': arg(b, 'INDEX'); listOp('DEL', b); return;
          case 'data_deletealloflist': listOp('CLEAR', b); return;
          case 'data_insertatlist': arg(b, 'ITEM'); arg(b, 'INDEX'); listOp('INSERT', b); return;
          case 'data_replaceitemoflist': arg(b, 'INDEX'); arg(b, 'ITEM'); listOp('REPLACE', b); return;
          case 'data_showvariable': case 'data_hidevariable': case 'data_showlist': case 'data_hidelist': return;   // ハブには表示がない（何もしない）
          case 'procedures_call': {
            const m = b.mutation || {};
            const ids = parseJson(m.argumentids);
            for (const aid of ids) arg(b, aid);
            u8(PROC_OP.PCALL); procCalls.push({ at: hole(), proccode: m.proccode, op: b.opcode }); u8(ids.length);
            return;
          }
          case 'event_broadcast': arg(b, 'BROADCAST_INPUT'); op('BCAST'); return;
          case 'event_broadcastandwait': arg(b, 'BROADCAST_INPUT'); op('BCAST_WAIT'); return;
          case 'data_setvariableto': arg(b, 'VALUE'); op('SET_VAR'); u16(varIndex(b.fields.VARIABLE)); return;
          case 'data_changevariableby': arg(b, 'VALUE'); op('CHG_VAR'); u16(varIndex(b.fields.VARIABLE)); return;
          case 'sensing_resettimer': op('TIMER_RESET'); return;
        }
        const h = HUB_FN[b.opcode];
        if (h && h.cmd) { callFn(b, h); return; }
        bad(b.opcode);
      };

      for (const id of Object.keys(B)) {
        const b = B[id];
        if (!b.topLevel || b.shadow) continue;
        let type = 0, harg = 0, pred = 0xFFFFFFFF;
        if (b.opcode === 'procedures_definition') {   // 自作ブロックの定義: ハットのあとでまとめて変換
          const proto = protoOf(b);
          if (proto && proto.mutation) procs.set(proto.mutation.proccode, { def: b, names: parseJson(proto.mutation.argumentnames), at: -1 });
          continue;
        }
        if (b.opcode === 'event_whenflagclicked') type = HAT.FLAG;
        else if (b.opcode === 'event_whenbroadcastreceived') { type = HAT.BCAST; harg = str(String(b.fields.BROADCAST_OPTION.value).toLowerCase()); }
        else if (b.opcode === 'evprimecomm_whenNetReceived') {
          const n = constArg(b, 'NET');
          if (n === null) { bad(b.opcode, '「通信ネット … で値を受け取ったとき」のネット名には、文字を直接書いてください'); continue; }
          type = HAT.NET; harg = str(n.trim());
        } else if (HUB_FN[b.opcode] && HUB_FN[b.opcode].edge) {
          const h = HUB_FN[b.opcode];
          type = HAT.EDGE; pred = code.length;
          callFn(b, h); op('PRED_END');
        } else {
          // ハットでない置きっぱなしのブロックは Scratch でも動かないので無視。ほかのハット（スプライトがクリックされた等）は書き込めない
          const isHat = vm.runtime.getIsHat && vm.runtime.getIsHat(b.opcode);
          if (isHat) bad(b.opcode);
          continue;
        }
        const body = code.length;
        stack(b.next);
        op('END');
        hats.push({ type, arg: harg, pred, body });
      }
      // 自作ブロックの定義（このスプライトの中で呼べる）。本体の終わりで戻る
      for (const p of procs.values()) {
        p.at = code.length;
        procArgs = p.names;
        stack(p.def.next);
        u8(PROC_OP.PRET);
        procArgs = null;
      }
      for (const c of procCalls) {
        const p = procs.get(c.proccode);
        if (p) patch(c.at, p.at); else bad(c.op, `自作ブロック「${String(c.proccode || '').replace(/ %[snb]/g, ' …')}」の定義が見つかりません`);
      }
    }
    if (errors.size) return { errors: [...errors.entries()].map(([k, n]) => (n > 1 ? `${k} ×${n}` : k)) };
    if (!hats.length) return { errors: ['「旗が押されたとき」などのハットで始まるスクリプトがありません'] };

    // ファイルにまとめる
    const out = [];
    const w8 = v => out.push(v & 0xFF), w16 = v => { w8(v); w8(v >> 8); }, w32 = v => { w8(v); w8(v >>> 8); w8(v >>> 16); w8(v >>> 24); };
    const wstr = s => { const b = clipUtf8(s, 255); w8(b.length); out.push(...b); };
    out.push(0x45, 0x56, 0x50, lists.length ? 0x32 : 0x31);   // EVP1（リストがあれば EVP2）
    const wval = v => {
      const n = typeof v === 'number' ? v : (String(v).trim() !== '' ? Number(v) : NaN);
      if (Number.isFinite(n)) { w8(0); const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, n, true); out.push(...b); }
      else { w8(1); wstr(v); }
    };
    w16(vars.length);
    for (const v of vars) wval(v);
    if (lists.length) {
      w16(lists.length);
      for (const L of lists) { const items = L.slice(0, 1000); w16(items.length); for (const v of items) wval(v); }
    }
    w16(strs.length); for (const s of strs) wstr(s);
    w16(hats.length); for (const h of hats) { w8(h.type); w16(h.arg); w32(h.pred); w32(h.body); }
    w32(code.length); out.push(...code);
    return { bytes: new Uint8Array(out), hats: hats.length, vars: vars.length, lists: lists.length };
  }

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (const b of bytes) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); }
    return (~c) >>> 0;
  }

  // 書き込み: [開始][データ × n][終わり] → そのままハブで動かす
  // ハブに送る名前: UTF-8 で 48 バイトまで（文字の途中で切らない）。空なら「プログラム」
  function hubProgName(title) {
    const enc = new TextEncoder();
    let name = String(title || '').trim() || 'プログラム';
    while (enc.encode(name).length > 48) name = Array.from(name).slice(0, -1).join('');
    return Array.from(enc.encode(name));
  }
  async function downloadToHub(onProgress, title) {
    if (!link.connected) return { ok: false, errors: ['ハブに接続してください'] };
    const vm = Scratch.vm;
    const r = compileProject(vm);
    if (r.errors) return { ok: false, errors: r.errors };
    const bytes = r.bytes, crc = crc32(bytes);
    const le32 = v => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF];
    vm.stopAll();
    await link.send(OP.PROG_STOP);
    let res = await link.send(OP.PROG_BEGIN, [...le32(bytes.length), ...le32(crc), ...hubProgName(title)]);
    if (res.status === 0x84) return { ok: false, errors: ['このハブのファームは書き込みに対応していません（0.8.0 以上が必要）'] };
    if (res.status !== ST.ACCEPTED) return { ok: false, errors: [`書き込みを始められませんでした（${res.status}）`] };
    const CHUNK = 52;   // MTU 64 − 3 − [seq][op][位置 4]
    for (let off = 0; off < bytes.length; off += CHUNK) {
      res = await link.send(OP.PROG_DATA, [...le32(off), ...bytes.subarray(off, off + CHUNK)]);
      if (res.status !== ST.ACCEPTED) return { ok: false, errors: [`送る途中で失敗しました（${off} バイト目）`] };
      if (onProgress) onProgress(Math.min(1, (off + CHUNK) / bytes.length));
    }
    res = await link.send(OP.PROG_END);
    if (res.status !== ST.ACCEPTED) return { ok: false, errors: [`ハブで保存できませんでした（理由 ${res.payload[0] << 24 >> 24}）`] };
    await link.send(OP.PROG_RUN);
    return { ok: true, size: bytes.length, hats: r.hats };
  }

  // 並び（エディタ側でも make-toolbox-xml.js で SPIKE の順に並べ直す）
  const hub = new EVPrimeHub();
  // エディタの上の帯（メニューバー）の「接続／切断」ボタンから使う（editor/scratch-gui の evprime-connect.jsx）
  window.EVPrime = {
    // つなぎ直したら「エディタで実行中」は解く（前に旗を押したままだと、ハットが勝手に反応していた）
    connect: () => { pcSession = false; return hub.connect(); },
    disconnect: () => { pcSession = false; return hub.disconnect(); },
    get connected() { return link.connected; },
    // メニューバーの「実行」: ハブで動いている書き込んだプログラムを止めてから、PC で緑の旗と同じように動かす
    run: async () => { if (link.connected) await link.send(OP.PROG_STOP); Scratch.vm.greenFlag(); },
    // iPad でステージを隠しているときの「停止」（赤い停止と同じ）
    stop: () => Scratch.vm.stopAll(),
    // メニューバーの「ハブに書き込む」: {ok, errors?, size?}
    download: (onProgress, title) => downloadToHub(onProgress, title),
    compile: () => compileProject(Scratch.vm),   // 確かめる用
    get fw() { return link.connected && link.info ? link.info.fw : ''; },
  };
  register(hub);
  register(new EVPrimeMotor());
  register(new EVPrimeDrive());
  register(new EVPrimeDC());
  register(new EVPrimeDisplay());
  register(new EVPrimeSound());
  register(new EVPrimeSensor());
  register(new EVPrimeButton());
  register(new EVPrimeComm());
})(Scratch);
