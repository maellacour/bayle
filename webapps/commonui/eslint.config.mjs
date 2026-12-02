import { javascript } from '../../eslint.base.mjs';

// runtime scripts (node) and date helpers bundled in the frontends
export default javascript({ env: ['node', 'browser'] });
