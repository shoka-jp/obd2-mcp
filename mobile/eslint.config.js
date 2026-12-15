const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([expoConfig, { ignores: ['dist/*'] },
  // The vendored files stay identical to the server's copies and keep the server's style.
  { files: ['src/core/vendor/*.ts'], rules: { '@typescript-eslint/array-type': 'off' } }]);
