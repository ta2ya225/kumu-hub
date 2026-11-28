/**
 * KUMU HUB: カラーセンサーの色を「色の丸」で選ぶメニュー（SPIKE の色パレットと同じ考え方）
 *
 * - 拡張 evprimedistance の COLOR メニュー（shadow ブロック evprimedistance_menu_COLOR）だけを、この部品に差し替える。
 * - 値はこれまでと同じ文字（'赤' '青' … 'なし'）。保存したプロジェクトや「ハブに書き込む」はそのまま動く。
 * - メニューの楕円そのものを選んだ色で塗り、押すと 3×3 の色の丸が出る。
 * scratch-blocks は作り直さず、ここで FieldDropdown を継承して Field.register する（blocks.jsx から install を呼ぶ）。
 */

// 並びは SPIKE のパレットに近づけた。3 列 × 4 段（紫 青 水色 / 青緑 緑 黄 / ピンク 赤 灰色 / 白 黒 なし）
// 青緑・灰色・ピンクは 2026-11-24 にユーザーの LEGO（ダークターコイズ・ライトグレー・コーラル）に合わせて追加
const PALETTE = [
    {value: '紫', color: '#E000B0'},
    {value: '青', color: '#0090F5'},
    {value: '水色', color: '#77E8FF'},
    {value: '青緑', color: '#00A7A4'},
    {value: '緑', color: '#00A845'},
    {value: '黄', color: '#FFE05A'},
    {value: 'ピンク', color: '#FF6F61'},
    {value: '赤', color: '#FF000C'},
    {value: '灰色', color: '#A3A8AC'},
    {value: '白', color: '#FFFFFF'},
    {value: '黒', color: '#000000'},
    {value: 'なし', color: null}
];
const FIELD_TYPE = 'field_evprime_color';
const MENU_TYPES = ['evprimedistance_menu_COLOR'];
const SWATCH = 46; // 丸の直径（px）
const CELL = 64; // マスの大きさ（px）

const colorOf = value => {
    const p = PALETTE.find(x => x.value === value);
    return p ? p.color : null;
};

// 「なし」の丸: 白地に赤い斜線
const noneBackground = 'linear-gradient(135deg, transparent 46%, #C80000 46%, #C80000 54%, transparent 54%), #FFFFFF';

let installed = false;

/**
 * @param {object} ScratchBlocks scratch-blocks
 */
const install = ScratchBlocks => {
    if (installed || !ScratchBlocks || !ScratchBlocks.FieldDropdown) return;
    installed = true;
    const SB = ScratchBlocks;

    const FieldEvColor = function (options) {
        SB.FieldDropdown.call(this, options);
    };
    FieldEvColor.prototype = Object.create(SB.FieldDropdown.prototype);
    FieldEvColor.prototype.constructor = FieldEvColor;
    FieldEvColor.fromJson = element => new FieldEvColor(element.options);

    // 文字は出さず、楕円を選んだ色で塗る（「なし」だけ文字）
    FieldEvColor.prototype.setText = function (text) {
        const value = this.getValue ? this.getValue() : null;
        const color = colorOf(value);
        SB.FieldDropdown.prototype.setText.call(this, color ? '    ' : text);
    };
    // ブロックの色を塗り直すと、ブロックが文字を書き直す（setText）ので、ここから setText は呼ばない。同じ色なら何もしない
    FieldEvColor.prototype.paintBlock_ = function () {
        const block = this.sourceBlock_;
        if (!block || !block.isShadow || !block.isShadow() || this.painting_) return;
        const color = colorOf(this.getValue()) || '#FFFFFF';   // 「なし」は白地に「なし」の文字
        if (block.getColour() === color) return;
        this.painting_ = true;
        try {
            // 白い丸にも縁が見えるように、縁（tertiary）は少し暗い灰色
            block.setColour(color, color, color === '#FFFFFF' ? '#B0B0B0' : '#00000055');
        } finally {
            this.painting_ = false;
        }
    };
    FieldEvColor.prototype.setValue = function (newValue) {
        SB.FieldDropdown.prototype.setValue.call(this, newValue);
        this.paintBlock_();   // 値が変わるたびに塗る（文字は空白のままなので setText では分からない）
    };
    FieldEvColor.prototype.init = function (block) {
        SB.FieldDropdown.prototype.init.call(this, block);
        this.paintBlock_();
    };

    FieldEvColor.prototype.showEditor_ = function () {
        const DD = SB.DropDownDiv;
        if (DD.hideIfOwner && DD.hideIfOwner(this)) return;
        DD.hideWithoutAnimation();
        DD.clearContent();
        const content = DD.getContentDiv();
        content.setAttribute('role', 'menu');
        content.style.width = `${CELL * 3}px`;
        content.style.display = 'flex';
        content.style.flexWrap = 'wrap';
        const current = this.getValue();
        PALETTE.forEach(p => {
            const cell = document.createElement('button');
            cell.setAttribute('role', 'menuitem');
            cell.title = p.value;
            cell.setAttribute('data-value', p.value);
            Object.assign(cell.style, {
                width: `${CELL - 6}px`,
                height: `${CELL - 6}px`,
                margin: '3px',
                padding: '0',
                border: p.value === current ? '3px solid #FFFFFF' : '1px solid rgba(0,0,0,0.25)',
                borderRadius: '6px',
                background: p.value === current ? 'rgba(255,255,255,0.35)' : 'rgba(0,0,0,0.12)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer'
            });
            const dot = document.createElement('span');
            Object.assign(dot.style, {
                width: `${SWATCH}px`,
                height: `${SWATCH}px`,
                borderRadius: '50%',
                background: p.color || noneBackground,
                border: '1px solid rgba(0,0,0,0.3)',
                pointerEvents: 'none'
            });
            cell.appendChild(dot);
            const pick = e => {
                e.preventDefault();
                this.setValue(p.value);
                DD.hide();
            };
            cell.addEventListener('mouseup', pick);
            cell.addEventListener('click', pick);
            cell.addEventListener('mousedown', e => e.preventDefault());
            content.appendChild(cell);
        });
        const block = this.sourceBlock_;
        const parent = block.getParent ? block.getParent() : null;
        const ref = parent || block;
        DD.setColour(ref.getColourSecondary ? ref.getColourSecondary() : ref.getColour(), ref.getColourTertiary());
        if (DD.setCategory && ref.getCategory) DD.setCategory(ref.getCategory());
        DD.showPositionedByBlock(this, block);
    };

    SB.Field.register(FIELD_TYPE, FieldEvColor);
};

/**
 * カラーメニューの shadow ブロックの JSON を、この部品を使う形に書き換える。
 * @param {object} json scratch-blocks のブロック定義（拡張から来たもの）
 * @returns {object} 書き換えた JSON（対象でなければそのまま）
 */
const patchMenuJson = json => {
    if (!json || !MENU_TYPES.includes(json.type) || !Array.isArray(json.args0)) return json;
    return {
        ...json,
        args0: json.args0.map(a => (a && a.type === 'field_dropdown' ? {...a, type: FIELD_TYPE} : a))
    };
};

// 緊急停止（赤いブロック）の中のメニューの色。ブロックは拡張側で赤にしているが、メニュー（shadow）はカテゴリの色
// （KUMU HUB のグレー）のままだった。サーボ ID のメニュー evprimehub_menu_ID は緊急停止のブロックだけが使うので、赤にそろえる
const RED_MENUS = {
    evprimehub_menu_ID: {colour: '#E53935', colourSecondary: '#C62828', colourTertiary: '#B71C1C', colourQuaternary: '#B71C1C'}
};

/**
 * テーマを当てたあとのメニューの JSON の色を、使うブロックの色に合わせる。
 * @param {object} json scratch-blocks のブロック定義
 * @returns {object} 書き換えた JSON（対象でなければそのまま）
 */
const patchMenuColors = json => (json && RED_MENUS[json.type] ? {...json, ...RED_MENUS[json.type]} : json);

export {install, patchMenuJson, patchMenuColors};
