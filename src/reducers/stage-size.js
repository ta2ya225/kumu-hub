import {STAGE_DISPLAY_SIZES} from '../lib/layout-constants.js';
import {IS_KUMU_APP} from '../lib/evprime';

const SET_STAGE_SIZE = 'scratch-gui/StageSize/SET_STAGE_SIZE';

const initialState = {
    // iPad は画面が狭いので、ブロックの場所を広くとるため小さいステージで始める
    stageSize: IS_KUMU_APP ? STAGE_DISPLAY_SIZES.small : STAGE_DISPLAY_SIZES.full
};

const reducer = function (state, action) {
    if (typeof state === 'undefined') state = initialState;
    switch (action.type) {
    case SET_STAGE_SIZE:
        return {
            stageSize: action.stageSize
        };
    default:
        return state;
    }
};

const setStageSize = function (stageSize) {
    return {
        type: SET_STAGE_SIZE,
        stageSize: stageSize
    };
};

export {
    reducer as default,
    initialState as stageSizeInitialState,
    setStageSize
};
