"""Crea il pacchetto .vsix dell'estensione senza strumenti npm: un .vsix è uno zip con un manifesto.

Uso: python tools/build-vsix.py  →  dist/maat-studio-<versione>.vsix
"""
import json
import pathlib
import zipfile
from xml.sax.saxutils import escape

ROOT = pathlib.Path(__file__).resolve().parent.parent
EXT = ROOT / "extension"
INCLUDE = ["package.json", "package.nls.json", "package.nls.it.json", "extension.js", "lib", "media", "README.md", "LICENSE"]

pkg = json.loads((EXT / "package.json").read_text(encoding="utf-8"))
version = pkg["version"]
out = ROOT / "dist" / f"{pkg['name']}-{version}.vsix"
out.parent.mkdir(exist_ok=True)
# the extension icon (package.json «icon»), as vsce declares it: in the metadata and as the default icon asset
icon = pkg.get("icon")
icon_meta = f"\n    <Icon>extension/{escape(icon)}</Icon>" if icon else ""
icon_asset = f'\n    <Asset Type="Microsoft.VisualStudio.Services.Icons.Default" Path="extension/{escape(icon)}" Addressable="true" />' if icon else ""

manifest = f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">
  <Metadata>
    <Identity Language="en-US" Id="{pkg['name']}" Version="{version}" Publisher="{pkg['publisher']}" />
    <DisplayName>{escape(pkg['displayName'])}</DisplayName>
    <Description xml:space="preserve">{escape(pkg['description'])}</Description>
    <Tags></Tags>
    <Categories>Other</Categories>
    <GalleryFlags>{'Public Preview' if pkg.get('preview') else 'Public'}</GalleryFlags>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="{escape(pkg['engines']['vscode'])}" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value="" />
      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace" />
      <Property Id="Microsoft.VisualStudio.Code.LocalizedLanguages" Value="" />
    </Properties>
    <License>extension/LICENSE</License>{icon_meta}
  </Metadata>
  <Installation>
    <InstallationTarget Id="Microsoft.VisualStudio.Code" />
  </Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true" />{icon_asset}
  </Assets>
</PackageManifest>
"""

content_types = """<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension=".json" ContentType="application/json" />
  <Default Extension=".js" ContentType="application/javascript" />
  <Default Extension=".css" ContentType="text/css" />
  <Default Extension=".svg" ContentType="image/svg+xml" />
  <Default Extension=".png" ContentType="image/png" />
  <Default Extension=".md" ContentType="text/markdown" />
  <Default Extension=".vsixmanifest" ContentType="text/xml" />
  <Default Extension="" ContentType="text/plain" />
</Types>
"""

files = []
for name in INCLUDE:
    p = EXT / name
    if p.is_dir():
        files += sorted(x for x in p.rglob("*") if x.is_file())
    elif p.is_file():
        files.append(p)
    else:
        raise SystemExit(f"manca {p}")

with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("extension.vsixmanifest", manifest)
    z.writestr("[Content_Types].xml", content_types)
    for f in files:
        z.write(f, "extension/" + f.relative_to(EXT).as_posix())

print(out)
print(f"{len(files)} file")
