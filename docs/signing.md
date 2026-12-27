# Signing

The installers are not signed yet. Releases do carry a free GitHub build attestation, which shows the workflow and
commit that built a file:

```sh
gh attestation verify <file> --repo ChoiceZero/transformr
```

An attestation does not remove the Windows or macOS warnings. These steps would. Check current prices and rules with
each provider first, and never commit a certificate or password.

## macOS

1. Join the [Apple Developer Program](https://developer.apple.com/programs/), which has a yearly fee.
2. Create a **Developer ID Application** certificate and export it as `.p12`. Create an App Store Connect API key (`.p8`).
3. Store them as secrets:
   ```sh
   base64 -w0 certificate.p12 | gh secret set MACOS_CERTIFICATE
   gh secret set MACOS_CERTIFICATE_PASSWORD
   gh secret set APPLE_API_KEY_P8 < AuthKey.p8
   gh secret set APPLE_API_KEY_ID
   gh secret set APPLE_API_ISSUER
   ```
4. In `.github/workflows/desktop.yml`, pass them to `npm run package` on macOS as `CSC_LINK`, `CSC_KEY_PASSWORD`,
   `APPLE_API_KEY` (the path of the `.p8` file), `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`, and remove
   `CSC_IDENTITY_AUTO_DISCOVERY` there. Add `secrets: inherit` to the `desktop` job in `build-release.yml` and to the job
   in `release.yml` and `prerelease.yml`. See [electron-builder's guide](https://www.electron.build/docs/features/code-signing/).

## Windows

[SignPath Foundation](https://signpath.org/) signs open source projects for free once they have a release. Apply there
and follow their GitHub Actions instructions. [Azure Artifact Signing](https://learn.microsoft.com/azure/artifact-signing/)
is a paid alternative, limited to some countries and kinds of account.
