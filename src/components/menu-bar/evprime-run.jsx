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

const POLL_MS = 500;

const kanaMode = () => {
    try {
        return localStorage.getItem('tw:language') === 'ja-Hira';
    } catch (e) {
        return false;
    }
};

class EVPrimeRunButtons extends React.Component {
    constructor (props) {
        super(props);
        this.state = {ready: false, connected: false, kana: false, busy: false, progress: 0, done: false};
        this.poll = this.poll.bind(this);
        this.handleRun = this.handleRun.bind(this);
        this.handleDownload = this.handleDownload.bind(this);
    }
    componentDidMount () {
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
        api.download(p => this.setState({progress: p}))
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
        else if (done) dlText = kana ? 'かきこみました ✓' : '書き込みました ✓';
        return (
            <React.Fragment>
                <div
                    className={classNames(this.props.className)}
                    onClick={this.handleRun}
                    title={kana ? 'PCで プログラムを うごかす' : 'PC でプログラムを動かす（緑の旗と同じ）'}
                >
                    <span style={{marginRight: '0.3rem'}}>{'▶'}</span>
                    <span>{kana ? 'じっこう' : '実行'}</span>
                </div>
                <div
                    className={classNames(this.props.className)}
                    onClick={this.handleDownload}
                    style={{opacity: connected ? 1 : 0.55}}
                    title={kana ?
                        'ハブに かきこんで、PCなしで うごかす（ハブの ボタンを ながおしで スタート・ストップ）' :
                        'ハブに書き込んで、PC なしで動かす（ハブのボタン長押しで開始・停止）'}
                >
                    <span style={{marginRight: '0.3rem'}}>{'⬇'}</span>
                    <span>{dlText}</span>
                </div>
            </React.Fragment>
        );
    }
}

EVPrimeRunButtons.propTypes = {
    className: PropTypes.string
};

export default EVPrimeRunButtons;
