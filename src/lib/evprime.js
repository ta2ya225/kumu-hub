/**
 * KUMU HUB editor customizations.
 *
 * - The KUMU HUB sensor extension is bundled as a static file next to the editor
 *   (static/evprime/evprime-sensor.js → <ROOT>evprime/evprime-sensor.js).
 * - It is trusted (runs without the sandbox, so Web Bluetooth works) and is loaded
 *   automatically whenever a project is loaded, including new empty projects.
 * - make-toolbox-xml.js places its category at the top of the palette.
 */

// The bundled file registers several extensions (categories). Ids match the earlier extensions
// ('evprime' / 'evprimedrive' from 1010, 'evprimedistance' for sensors) so saved projects still open.
export const EVPRIME_EXTENSION_ID = 'evprimedistance';
export const EVPRIME_HUB_ID = 'evprimehub';
export const EVPRIME_MOTOR_ID = 'evprime';
export const EVPRIME_DRIVE_ID = 'evprimedrive';
export const EVPRIME_DC_ID = 'evprimedc';
export const EVPRIME_DISPLAY_ID = 'evprimedisplay';
export const EVPRIME_SOUND_ID = 'evprimesound';
export const EVPRIME_SENSOR_ID = EVPRIME_EXTENSION_ID;
export const EVPRIME_COMM_ID = 'evprimecomm';
export const EVPRIME_BUTTON_ID = 'evprimebutton';

// iPad アプリ（WKWebView、kumu://app/）で開いているとき true。表示の「PC」を「iPad」にする・絵文字を出さない
// PC で iPad の見た目を確かめるときは localStorage.kumuIpad = '1'（URL の ? は読み込みの途中で消えるので使えない）
const forceIpad = () => {
    try {
        return localStorage.getItem('kumuIpad') === '1';
    } catch (e) {
        return false;
    }
};
export const IS_KUMU_APP = typeof location !== 'undefined' && (location.protocol === 'kumu:' || forceIpad());
export const DEVICE_NAME = IS_KUMU_APP ? 'iPad' : 'PC';

const EVPRIME_EXTENSION_PATH = 'evprime/evprime-sensor.js';

/**
 * @returns {string} Absolute URL of the bundled KUMU HUB extension on this site.
 */
export const getEvPrimeExtensionURL = () => (
    new URL(`${process.env.ROOT || ''}${EVPRIME_EXTENSION_PATH}`, location.href).href
);

/**
 * @param {string} url Extension URL
 * @returns {boolean} True if this is the bundled KUMU HUB extension served from this site.
 */
export const isEvPrimeExtensionURL = url => {
    try {
        const parsed = new URL(url, location.href);
        // origin ではなく protocol + host で比べる（iPad アプリの kumu://app/ は URL の origin が "null" になり、
        // location.origin と合わず、拡張が信頼されずに読み込まれなかったため）
        return parsed.protocol === location.protocol && parsed.host === location.host &&
            parsed.pathname.endsWith(`/${EVPRIME_EXTENSION_PATH}`);
    } catch (e) {
        return false;
    }
};

/**
 * Keep the KUMU HUB extension loaded in this VM.
 * @param {VirtualMachine} vm Scratch VM
 */
export const installEvPrime = vm => {
    // scratch-vm は http/https/data/file の URL しか拡張として受け付けない。
    // iPad アプリ（kumu://app/）でも同梱の KUMU HUB 拡張だけは通す
    const em = vm.extensionManager;
    if (!em._evprimeUrlPatched) {
        const isValid = em._isValidExtensionURL.bind(em);
        em._isValidExtensionURL = url => isValid(url) || isEvPrimeExtensionURL(url);
        em._evprimeUrlPatched = true;
    }
    let loading = null;
    const ensureLoaded = () => {
        if (loading || vm.extensionManager.isExtensionLoaded(EVPRIME_EXTENSION_ID)) return;
        loading = vm.extensionManager.loadExtensionURL(getEvPrimeExtensionURL())
            .catch(err => {
                // eslint-disable-next-line no-console
                console.error('KUMU HUB: failed to load extension', err);
            })
            .then(() => {
                loading = null;
            });
    };
    // A project load may reset loaded extensions, so check after every load.
    vm.on('workspaceUpdate', ensureLoaded);
    ensureLoaded();
};
