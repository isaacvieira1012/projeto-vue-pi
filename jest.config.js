module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.js'],
  globalSetup: '<rootDir>/tests/helpers/globalSetup.js',
  collectCoverageFrom: ['src/**/*.js', '!src/server.js'],
};
