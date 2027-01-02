# DSH Go 2.3.3 plugin ownership resolution

The bridge verifies every declared core module before exposing third-party
settings. The Android r17 distribution omits an optional dependency of
dsh-cua-mcp. Even disabled declarations participate in this ownership check.
The resulting entry-unavailable state affects unrelated packages.

These two unchanged files come from the MIT-licensed distribution of
[@deepseek-ai/dsh-cua-macos 0.3.0-rc.2](https://registry.npmjs.org/@deepseek-ai/dsh-cua-macos/-/dsh-cua-macos-0.3.0-rc.2.tgz).
The tarball integrity in DSH Go's pinned runtime lock is
sha512-3HRm21TmyWvg/N/tt2w+55HlQNRlTgWwYf0hwMLrX9+y/PA+p87UCb8pmX4dcytSG/C4rowZ6j8x+z963Tubew==.
Only package.json and lib/index.js are packaged so Node can resolve the
actual declaration. No native binaries, install scripts or service registration
are added. The upstream platform condition keeps the provider disabled.
The upstream guard and runtime archive are unchanged. An existing module
directory, a link or a different runtime version is always left alone.
