/**
 * Electron Fuses configuration enforced during production packaging.
 * Prevents the packaged Electron binary from being abused as a generic Node runtime.
 */
module.exports = {
  version: 1,
  RunAsNode: false,
  EnableCookieEncryption: true,
  EnableNodeOptionsEnvironmentVariable: false,
  EnableNodeCliInspectArguments: false,
  EnableEmbeddedAsarIntegrityValidation: true,
  OnlyLoadAppFromAsar: true,
};
