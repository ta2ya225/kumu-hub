/**
 * KUMU HUB: "接続 / 切断" button in the menu bar.
 * Uses window.EVPrime, which the bundled KUMU HUB extension (static/evprime/evprime-sensor.js) defines.
 * The click calls navigator.bluetooth.requestDevice synchronously, so the browser's user-gesture rule is met.
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';

const POLL_MS = 500;

class EVPrimeConnectButton extends React.Component {
    constructor (props) {
        super(props);
        this.state = {connected: false, ready: false, kana: false};
        this.handleClick = this.handleClick.bind(this);
        this.poll = this.poll.bind(this);
    }
    componentDidMount () {
        this.poll();
        this.timer = setInterval(this.poll, POLL_MS);
    }
    componentWillUnmount () {
        clearInterval(this.timer);
    }
    poll () {
        const api = window.EVPrime;
        const ready = !!api;
        const connected = !!(api && api.connected);
        let kana = false;   // 「かな」モード（evprime-kana.jsx。選んだ言語は tw:language に残る）
        try {
            kana = localStorage.getItem('tw:language') === 'ja-Hira';
        } catch (e) { /* ignore */ }
        if (ready !== this.state.ready || connected !== this.state.connected || kana !== this.state.kana) {
            this.setState({ready, connected, kana});
        }
    }
    handleClick () {
        const api = window.EVPrime;
        if (!api) return;
        if (api.connected) {
            api.disconnect();
        } else {
            Promise.resolve(api.connect()).then(this.poll);
        }
    }
    render () {
        const {connected, ready, kana} = this.state;
        if (!ready) return null;
        return (
            <div
                className={classNames(this.props.className)}
                onClick={this.handleClick}
                title={connected ? 'KUMU HUB から切断する' : 'KUMU HUB に接続する'}
            >
                <span
                    style={{
                        display: 'inline-block',
                        width: '0.6rem',
                        height: '0.6rem',
                        borderRadius: '50%',
                        marginRight: '0.35rem',
                        background: connected ? '#4CE07A' : 'rgba(255, 255, 255, 0.45)',
                        boxShadow: connected ? '0 0 0 2px rgba(255, 255, 255, 0.6)' : 'none'
                    }}
                />
                <span>{connected ? (kana ? 'せつだん' : '切断') : (kana ? 'せつぞく' : '接続')}</span>
            </div>
        );
    }
}

EVPrimeConnectButton.propTypes = {
    className: PropTypes.string
};

export default EVPrimeConnectButton;
