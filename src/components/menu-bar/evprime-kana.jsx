/**
 * KUMU HUB: 「漢字 / ひらがな」の切り替え（メニューバーの「接続」の隣）。
 * Scratch の言語 'ja'（日本語）と 'ja-Hira'（にほんご）を切り替える。
 * 言語を変えると VM が拡張の getInfo を呼び直すので、KUMU HUB のブロックもひらがなになる。
 * 選んだ言語は tw:language（localStorage）に残る（reducers/locales.js）。
 */
import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import {connect} from 'react-redux';
import {selectLocale} from '../../reducers/locales';

const KANJI = 'ja';
const KANA = 'ja-Hira';

const pill = active => ({
    padding: '0.1rem 0.45rem',
    borderRadius: '0.6rem',
    background: active ? 'rgba(255, 255, 255, 0.95)' : 'transparent',
    color: active ? 'hsla(215, 100%, 45%, 1)' : 'inherit',
    fontWeight: active ? 'bold' : 'normal'
});

const EVPrimeKanaToggle = ({className, locale, messagesByLocale, onChange}) => {
    const isKana = locale === KANA;
    const isKanji = locale === KANJI;
    const set = next => {
        if (next === locale || !messagesByLocale[next]) return;
        onChange(next);
        document.documentElement.lang = next;
    };
    return (
        <div
            className={classNames(className)}
            title={isKana ? 'かんじに する' : 'ひらがなにする'}
            onClick={() => set(isKana ? KANJI : KANA)}
        >
            <span
                style={{
                    display: 'inline-flex',
                    border: '1px solid rgba(255, 255, 255, 0.6)',
                    borderRadius: '0.7rem',
                    padding: '1px'
                }}
            >
                <span style={pill(isKanji)}>{'漢字'}</span>
                <span style={pill(isKana)}>{'かな'}</span>
            </span>
        </div>
    );
};

EVPrimeKanaToggle.propTypes = {
    className: PropTypes.string,
    locale: PropTypes.string.isRequired,
    messagesByLocale: PropTypes.object, // eslint-disable-line react/forbid-prop-types
    onChange: PropTypes.func.isRequired
};

const mapStateToProps = state => ({
    locale: state.locales.locale,
    messagesByLocale: state.locales.messagesByLocale
});

const mapDispatchToProps = dispatch => ({
    onChange: locale => dispatch(selectLocale(locale))
});

export default connect(mapStateToProps, mapDispatchToProps)(EVPrimeKanaToggle);
