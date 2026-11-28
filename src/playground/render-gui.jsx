import React from 'react';
import GUI from '../containers/gui.jsx';
import {installEvPrime} from '../lib/evprime';

const searchParams = new URLSearchParams(location.search);
const cloudHost = searchParams.get('cloud_host') || 'wss://clouddata.turbowarp.org';

const RenderGUI = props => (
    <GUI
        cloudHost={cloudHost}
        canUseCloud
        hasCloudPermission
        canSave={false}
        basePath={process.env.ROOT}
        canEditTitle
        onVmInit={installEvPrime}
        {...props}
    />
);

export default RenderGUI;
