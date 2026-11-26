import { nextjs } from '../../eslint.base.mjs';

export default [
  ...nextjs(),
  {
    // eslint-plugin-react-hooks 7 (eslint-config-next 16) checks the code
    // for the React Compiler, which this app does not use: 36 findings in 24
    // components, left for the per-area rewrite (docs/ROADMAP.md, step 5).
    // The tenant app keeps them on.
    rules: {
      'react-hooks/immutability': 'off',
      'react-hooks/preserve-manual-memoization': 'off',
      'react-hooks/refs': 'off',
      'react-hooks/set-state-in-effect': 'off'
    }
  }
];
