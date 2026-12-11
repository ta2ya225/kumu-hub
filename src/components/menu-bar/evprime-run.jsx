/**
 * KUMU HUB: 「▶ 実行」と「⬇ ハブに書き込む」（メニューバーの「接続」の隣）
 *   実行          … PC でプログラムを動かす（緑の旗と同じ）。ハブで動いている書き込んだプログラムは止める
 *   ハブに書き込む … ブロックをハブで動く形に変えて送り、そのままハブで動かす（PC なしで動く。ボタン長押しで開始・停止）
 * 並べて置くのは「PC で動かす」と「ハブだけで動かす」の違いを見せるため。
 * window.EVPrime（static/evprime/evprime-sensor.js）の run / download を使う。
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import {IS_KUMU_APP, DEVICE_NAME} from '../../lib/evprime';

const POLL_MS = 500;

const kanaMode = () => {
    try {
        return localStorage.getItem('tw:language') === 'ja-Hira';
    } catch (e) {
        return false;
    }
};

// iPad: ステージ（右側の列）を隠す。隠しているときは「停止」ボタンを出す（ステージの上の赤い停止が見えないため）
const NO_STAGE_KEY = 'kumuNoStage';
const readNoStage = () => {
    try {
        const v = localStorage.getItem(NO_STAGE_KEY);
        return v === null ? true : v === '1';   // iPad は最初からステージなし
    } catch (e) {
        return true;
    }
};
const applyNoStage = on => {
    document.body.classList.toggle('kumu-no-stage', on);
    // ブロックの場所の大きさを測り直させる
    setTimeout(() => window.dispatchEvent(new Event('resize')), 0);
};

class EVPrimeRunButtons extends React.Component {
    constructor (props) {
        super(props);
        this.state = {ready: false, connected: false, kana: false, busy: false, progress: 0, done: false,
            noStage: IS_KUMU_APP && readNoStage()};
        this.handleStop = this.handleStop.bind(this);
        this.handleToggleStage = this.handleToggleStage.bind(this);
        this.poll = this.poll.bind(this);
        this.handleRun = this.handleRun.bind(this);
        this.handleDownload = this.handleDownload.bind(this);
    }
    componentDidMount () {
        if (IS_KUMU_APP) applyNoStage(this.state.noStage);
        this.poll();
        this.timer = setInterval(this.poll, POLL_MS);
    }
    componentWillUnmount () {
        clearInterval(this.timer);
        clearTimeout(this.doneTimer);
    }
    poll () {
        const api = window.EVPrime;
        const next = {ready: !!(api && api.download), connected: !!(api && api.connected), kana: kanaMode()};
        if (next.ready !== this.state.ready || next.connected !== this.state.connected || next.kana !== this.state.kana) {
            this.setState(next);
        }
    }
    handleRun () {
        const api = window.EVPrime;
        if (api && api.run) api.run();
    }
    handleStop () {
        const api = window.EVPrime;
        if (api && api.stop) api.stop();
    }
    handleToggleStage () {
        const noStage = !this.state.noStage;
        try {
            localStorage.setItem(NO_STAGE_KEY, noStage ? '1' : '0');
        } catch (e) {
            // 保存できなくても切り替えはする
        }
        applyNoStage(noStage);
        this.setState({noStage});
    }
    handleDownload () {
        const api = window.EVPrime;
        if (!api || this.state.busy) return;
        const kana = this.state.kana;
        if (!api.connected) {
            // eslint-disable-next-line no-alert
            alert(kana ? 'さきに「せつぞく」で ハブに つないでください' : '先に「接続」でハブにつないでください');
            return;
        }
        this.setState({busy: true, progress: 0, done: false});
        // プロジェクト名もハブに送る（ハブの「実行」の一覧にこの名前で並ぶ。同じ名前は上書き）
        api.download(p => this.setState({progress: p}), this.props.projectTitle)
            .then(r => {
                this.setState({busy: false, done: !!r.ok});
                if (r.ok) {
                    this.doneTimer = setTimeout(() => this.setState({done: false}), 2500);
                } else {
                    const head = kana ? 'ハブに かきこめませんでした' : 'ハブに書き込めませんでした';
                    // eslint-disable-next-line no-alert
                    alert(`${head}\n\n${(r.errors || []).map(e => `・${e}`).join('\n')}`);
                }
            })
            .catch(e => {
                this.setState({busy: false});
                // eslint-disable-next-line no-alert
                alert(`ハブに書き込めませんでした\n\n${e && e.message}`);
            });
    }
    render () {
        const {ready, connected, kana, busy, progress, done} = this.state;
        if (!ready) return null;
        let dlText = kana ? 'ハブにかきこむ' : 'ハブに書き込む';
        if (busy) dlText = `${kana ? 'かきこみちゅう' : '書き込み中'} ${Math.round(progress * 100)}%`;
        else if (done) dlText = kana ? (IS_KUMU_APP ? 'かきこみました' : 'かきこみました ✓') : (IS_KUMU_APP ? '書き込みました' : '書き込みました ✓');
        return (
            <React.Fragment>
                <div
                    className={classNames(this.props.className)}
                    onClick={this.handleRun}
                    title={kana ? `${DEVICE_NAME}で プログラムを うごかす` : `${DEVICE_NAME} でプログラムを動かす（緑の旗と同じ）`}
                >
                    {IS_KUMU_APP ? null : <span style={{marginRight: '0.3rem'}}>{'▶'}</span>}
                    <span>{kana ? 'じっこう' : '実行'}</span>
                </div>
                {IS_KUMU_APP && this.state.noStage ? (
                    <div
                        className={classNames(this.props.className)}
                        onClick={this.handleStop}
                        title={kana ? 'プログラムを とめる' : 'プログラムを止める（赤い停止と同じ）'}
                    >
                        <span>{kana ? 'ていし' : '停止'}</span>
                    </div>
                ) : null}
                <div
                    className={classNames(this.props.className)}
                    onClick={this.handleDownload}
                    style={{opacity: connected ? 1 : 0.55}}
                    title={kana ?
                        `ハブに かきこんで、${DEVICE_NAME}なしで うごかす（ハブの ボタンを ながおしで スタート・ストップ）` :
                        `ハブに書き込んで、${DEVICE_NAME} なしで動かす（ハブのボタン長押しで開始・停止）`}
                >
                    {IS_KUMU_APP ? null : <span style={{marginRight: '0.3rem'}}>{'⬇'}</span>}
                    <span>{dlText}</span>
                </div>
                {IS_KUMU_APP ? (
                    <div
                        className={classNames(this.props.className)}
                        onClick={this.handleToggleStage}
                        title={kana ? 'ステージを だす・かくす' : 'ステージを出す・隠す'}
                    >
                        <span>{this.state.noStage ?
                            (kana ? 'ステージを だす' : 'ステージを出す') :
                            (kana ? 'ステージを かくす' : 'ステージを隠す')}</span>
                    </div>
                ) : null}
            </React.Fragment>
        );
    }
}

EVPrimeRunButtons.propTypes = {
    className: PropTypes.string,
    projectTitle: PropTypes.string
};

export default EVPrimeRunButtons;
