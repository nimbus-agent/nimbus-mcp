# Changelog

## [0.4.3](https://github.com/nimbus-agent/nimbus-mcp/compare/mcp-v0.4.2...mcp-v0.4.3) (2026-12-30)


### Bug Fixes

* pass stop signals on, so the server does not outlive the launcher ([#42](https://github.com/nimbus-agent/nimbus-mcp/issues/42)) ([f116470](https://github.com/nimbus-agent/nimbus-mcp/commit/f116470c5bb1b67ebd4ec155037fee5fff07eaa3))

## [0.4.2](https://github.com/nimbus-agent/nimbus-mcp/compare/mcp-v0.4.1...mcp-v0.4.2) (2026-12-29)


### Bug Fixes

* pass the launcher's arguments on, so --agent &lt;name&gt; labels the agent ([#37](https://github.com/nimbus-agent/nimbus-mcp/issues/37)) ([cdc19c0](https://github.com/nimbus-agent/nimbus-mcp/commit/cdc19c035d858454087f833e90b749dc97bd3892))

## [0.4.1](https://github.com/nimbus-agent/nimbus-mcp/compare/mcp-v0.4.0...mcp-v0.4.1) (2026-08-25)


### Bug Fixes

* the install link shown when Nimbus cannot be found was a 404 ([#9](https://github.com/nimbus-agent/nimbus-mcp/issues/9)) ([0adda83](https://github.com/nimbus-agent/nimbus-mcp/commit/0adda8337802534a181f5decb514d6de9c6ed542))

## [0.4.0](https://github.com/nimbus-agent/nimbus-mcp/compare/mcp-v0.3.0...mcp-v0.4.0) (2026-08-22)


### Features

* resolve Nimbus installed via Scoop or Homebrew-on-Linux ([#7](https://github.com/nimbus-agent/nimbus-mcp/issues/7)) ([26ef2b1](https://github.com/nimbus-agent/nimbus-mcp/commit/26ef2b16ffd5a6c95d26a7f90110551f459d87aa))

## [0.3.0](https://github.com/nimbus-agent/nimbus-mcp/compare/mcp-v0.2.0...mcp-v0.3.0) (2026-08-22)


### Features

* add server.json for the MCP Registry listing ([#3](https://github.com/nimbus-agent/nimbus-mcp/issues/3)) ([9d5239c](https://github.com/nimbus-agent/nimbus-mcp/commit/9d5239c42b853c8f6a6676ef4fa9484ad992eb64))


### Bug Fixes

* correct the published README and complete the registry entry ([#6](https://github.com/nimbus-agent/nimbus-mcp/issues/6)) ([d074ea8](https://github.com/nimbus-agent/nimbus-mcp/commit/d074ea82d9dfc22a0a1b2c45a89597b726d180fc))

## [0.2.0](https://github.com/nimbus-agent/nimbus-mcp/compare/mcp-v0.1.0...mcp-v0.2.0) (2026-08-20)


### Features

* seed the launcher from the Nimbus monorepo ([2265804](https://github.com/nimbus-agent/nimbus-mcp/commit/22658047022011c2e8d50abd95538210686ddc6b))


### Bug Fixes

* use npm's canonical bin and repository forms ([6b97471](https://github.com/nimbus-agent/nimbus-mcp/commit/6b974711ef7bae1ed7590737b29da1c2dffa9d9d))
