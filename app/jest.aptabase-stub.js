// Tests never send anything to Aptabase: the SDK's calls do nothing here, and tests can check what was counted.
module.exports = { init: jest.fn(), trackEvent: jest.fn(), trackError: jest.fn(), dispose: jest.fn() };
