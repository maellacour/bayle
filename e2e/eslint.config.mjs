import { javascript } from '../eslint.base.mjs';
import pluginCypress from 'eslint-plugin-cypress';

// Cypress specs run on Mocha (describe/it/before...)
export default [
  ...javascript({ env: ['node', 'mocha'] }),
  pluginCypress.configs.recommended
];
