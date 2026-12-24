cask "mobarust" do
  arch arm: "arm64", intel: "x64"

  version "{{version}}"
  sha256 arm:   "{{sha256 macos-arm64.dmg}}",
         intel: "{{sha256 macos-x64.dmg}}"

  url "https://github.com/OthmaneBlial/MobaRust/releases/download/v#{version}/MobaRust-#{version}-macos-#{arch}.dmg"
  name "MobaRust"
  desc "Terminal and remote sessions over SSH, SFTP, RDP and VNC"
  homepage "https://github.com/OthmaneBlial/MobaRust"

  app "MobaRust.app"
  binary "#{appdir}/MobaRust.app/Contents/MacOS/mobarust"

  zap trash: [
    "~/Library/Application Support/com.othmane.mobarust",
    "~/Library/Caches/com.othmane.mobarust",
    "~/Library/Preferences/com.othmane.mobarust.plist",
    "~/Library/WebKit/com.othmane.mobarust",
  ]

  caveats <<~EOS
    MobaRust is not notarized by Apple. macOS asks before it opens it for the first time:
    System Settings > Privacy & Security > Open Anyway.
  EOS
end
