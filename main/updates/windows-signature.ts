import { execFile } from 'node:child_process';
import { win32 } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

// Fail closed when PowerShell or Authenticode verification cannot run.
export async function verifyWindowsInstaller(
  publishers: string[],
  installer: string,
): Promise<string | null> {
  const powershell = win32.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe',
  );
  const env = {
    ...process.env,
    STUDYHUB_INSTALLER_TO_VERIFY: installer,
    STUDYHUB_TRUSTED_PUBLISHERS: JSON.stringify(publishers),
  };
  // Windows PowerShell must find its own modules if launched from a PowerShell 7 session.
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === 'psmodulepath') delete env[key as keyof typeof env];
  }
  try {
    await run(
      powershell,
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        [
          "$ErrorActionPreference = 'Stop';",
          '$signature = Get-AuthenticodeSignature -LiteralPath $env:STUDYHUB_INSTALLER_TO_VERIFY;',
          '$publishers = ConvertFrom-Json -InputObject $env:STUDYHUB_TRUSTED_PUBLISHERS;',
          "if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode') { exit 2 };",
          '$name = $signature.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false);',
          'if ($publishers -cnotcontains $name -and $publishers -cnotcontains $signature.SignerCertificate.Subject) { exit 3 };',
        ].join(' '),
      ],
      {
        env,
        timeout: 90_000,
        windowsHide: true,
      },
    );
    return null;
  } catch (error) {
    const failure = error as { killed?: boolean; code?: number | string };
    if (failure.killed) return 'Windows Authenticode verification timed out.';
    if (failure.code === 2)
      return 'The installer is missing a valid embedded Authenticode signature.';
    if (failure.code === 3)
      return 'The Windows installer publisher did not match the expected name.';
    return 'Windows could not run Authenticode verification.';
  }
}
