// @ts-expect-error
import eslint_js_flatcompact_test from './projects/eslint-js-flatcompact.mjs';
import { testProject } from './utils.js';

console.log(eslint_js_flatcompact_test.files);

testProject('eslint-js-flatcompact', eslint_js_flatcompact_test);
