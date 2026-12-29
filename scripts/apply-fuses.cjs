const fs = require('node:fs');
const path = require('node:path');
const fusesConfig = require('../Wrap/fuses.config.cjs');

/**
 * electron-builder `afterPack` hook that enforces `Wrap/fuses.config.cjs`
 * on the packaged Electron binary before installer assembly and code signing.
 */
module.exports = async function applyElectronFuses(context) {
  const { flipFuses, FuseVersion, FuseV1Options } = require('@electron/fuses');
  const { appOutDir, electronPlatformName, packager } = context;
  const productFilename = packager.appInfo.productFilename;

  let electronBinaryPath;
  if (electronPlatformName === 'darwin') {
    electronBinaryPath = path.join(appOutDir, `${productFilename}.app`);
  } else if (electronPlatformName === 'win32') {
    electronBinaryPath = path.join(appOutDir, `${productFilename}.exe`);
  } else {
    electronBinaryPath = path.join(appOutDir, packager.executableName);
  }

  if (!fs.existsSync(electronBinaryPath)) {
    throw new Error(`Electron binary not found for fuse flipping: ${electronBinaryPath}`);
  }

  // Embedded ASAR integrity validation uses macOS Info.plist / Windows PE resource headers;
  // Linux ELF builds enforce OnlyLoadAppFromAsar + RunAsNode=false + Node CLI/env lockdowns.
  const enableAsarIntegrity =
    electronPlatformName === 'linux'
      ? false
      : Boolean(fusesConfig.EnableEmbeddedAsarIntegrityValidation);

  const resetAdHocDarwinSignature =
    electronPlatformName === 'darwin' && !process.env.CSC_LINK;

  console.log(
    `Applying Electron Fuses (Wrap/fuses.config.cjs) to ${electronBinaryPath} [platform=${electronPlatformName}, asarIntegrity=${enableAsarIntegrity}, resetAdHoc=${resetAdHocDarwinSignature}]...`,
  );

  await flipFuses(electronBinaryPath, {
    version: FuseVersion.V1,
    resetAdHocDarwinSignature,
    [FuseV1Options.RunAsNode]: Boolean(fusesConfig.RunAsNode),
    [FuseV1Options.EnableCookieEncryption]: Boolean(fusesConfig.EnableCookieEncryption),
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: Boolean(
      fusesConfig.EnableNodeOptionsEnvironmentVariable,
    ),
    [FuseV1Options.EnableNodeCliInspectArguments]: Boolean(
      fusesConfig.EnableNodeCliInspectArguments,
    ),
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: enableAsarIntegrity,
    [FuseV1Options.OnlyLoadAppFromAsar]: Boolean(fusesConfig.OnlyLoadAppFromAsar),
  });
};
