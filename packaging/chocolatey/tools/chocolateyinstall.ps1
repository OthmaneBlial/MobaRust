$ErrorActionPreference = 'Stop'

Install-ChocolateyPackage `
  -PackageName 'mobarust' `
  -FileType 'exe' `
  -SilentArgs '/S' `
  -Url64bit 'https://github.com/OthmaneBlial/MobaRust/releases/download/v{{version}}/MobaRust-{{version}}-windows-x64.exe' `
  -Checksum64 '{{sha256 windows-x64.exe}}' `
  -ChecksumType64 'sha256'
