# Changelog

## [0.20.0](https://github.com/constructorfleet/omo-webchat/compare/v0.19.0...v0.20.0) (2026-12-23)


### Features

* **image:** ship btrfs-progs and document isolated task storage ([#232](https://github.com/constructorfleet/omo-webchat/issues/232)) ([db55d6b](https://github.com/constructorfleet/omo-webchat/commit/db55d6bec035a6d2deb78906049815fe04205eaa))


### Bug Fixes

* **frontend:** render run summary hierarchy ([#234](https://github.com/constructorfleet/omo-webchat/issues/234)) ([e8b2048](https://github.com/constructorfleet/omo-webchat/commit/e8b20488391d7734f911629e1df915070551967d))
* **frontend:** show run totals on agent cards ([#237](https://github.com/constructorfleet/omo-webchat/issues/237)) ([76824d9](https://github.com/constructorfleet/omo-webchat/commit/76824d948be513bd28397c3d7dd6c90f1090fe15))
* **frontend:** warn on secret-like transcript copies ([#238](https://github.com/constructorfleet/omo-webchat/issues/238)) ([2115cbc](https://github.com/constructorfleet/omo-webchat/commit/2115cbc96067744d71355b51c077596358156fd4))
* **omoconfig:** validate saves against bundled schema ([#235](https://github.com/constructorfleet/omo-webchat/issues/235)) ([d9e932b](https://github.com/constructorfleet/omo-webchat/commit/d9e932ba065e9d285e739c9eea025a795b4a7e76))
* respect OIDC usernames and terminal launch context ([#239](https://github.com/constructorfleet/omo-webchat/issues/239)) ([b06d298](https://github.com/constructorfleet/omo-webchat/commit/b06d2988159c0440ea43dacd09c37c21d6572e75))

## [0.19.0](https://github.com/constructorfleet/omo-webchat/compare/v0.18.2...v0.19.0) (2026-12-21)


### Features

* project hook bundles and automation settings ([#213](https://github.com/constructorfleet/omo-webchat/issues/213)) ([fbdd04f](https://github.com/constructorfleet/omo-webchat/commit/fbdd04fa7f1f791bd48bc1d5fb57dfc485968a35))


### Bug Fixes

* **chat:** clear stale blocked goal on new turn ([#229](https://github.com/constructorfleet/omo-webchat/issues/229)) ([e8e2721](https://github.com/constructorfleet/omo-webchat/commit/e8e2721b70cfd6ddc4e92f2a621fcd92c0ffee6c)), refs [#214](https://github.com/constructorfleet/omo-webchat/issues/214)
* **frontend:** improve subagent card layout ([#227](https://github.com/constructorfleet/omo-webchat/issues/227)) ([eb0ad10](https://github.com/constructorfleet/omo-webchat/commit/eb0ad10a8d8cc4e4549bf0e631966a30a6190bbb))
* make project access live without engine restart ([#230](https://github.com/constructorfleet/omo-webchat/issues/230)) ([d777255](https://github.com/constructorfleet/omo-webchat/commit/d77725508869c5c5af5673054298b374d83cdbf4))
* **wsbridge:** allow long todo history reads ([#228](https://github.com/constructorfleet/omo-webchat/issues/228)) ([36953e6](https://github.com/constructorfleet/omo-webchat/commit/36953e6e1c23b02ce9dbb5b34191fac333dab89e)), refs [#216](https://github.com/constructorfleet/omo-webchat/issues/216)

## [0.18.2](https://github.com/constructorfleet/omo-webchat/compare/v0.18.1...v0.18.2) (2026-12-19)


### Bug Fixes

* long session opens get ten minutes instead of two ([#224](https://github.com/constructorfleet/omo-webchat/issues/224)) ([26406db](https://github.com/constructorfleet/omo-webchat/commit/26406db6c316dcaef2ce8fe8e5bd6a0b43854bd7))

## [0.18.1](https://github.com/constructorfleet/omo-webchat/compare/v0.18.0...v0.18.1) (2026-12-19)


### Bug Fixes

* **chat:** run extension slash commands mid-run instead of queueing them ([#223](https://github.com/constructorfleet/omo-webchat/issues/223)) ([3633500](https://github.com/constructorfleet/omo-webchat/commit/36335005fe8cb5d811ba67112b245f9f664c530e))
* **dag:** Scope and inspect DAG runs ([#218](https://github.com/constructorfleet/omo-webchat/issues/218)) ([b66be16](https://github.com/constructorfleet/omo-webchat/commit/b66be166ed0c277fb2e72fd362168f8fca0b02a6))
* long chats finish opening instead of restarting on every visit ([#222](https://github.com/constructorfleet/omo-webchat/issues/222)) ([18ed360](https://github.com/constructorfleet/omo-webchat/commit/18ed360799ff3992ff893ec8f32b084c9710b262))
* **permission-request:** clarify external directory permission requests ([#219](https://github.com/constructorfleet/omo-webchat/issues/219)) ([3b0d4f1](https://github.com/constructorfleet/omo-webchat/commit/3b0d4f1270eaa03c5dc199b4d049605e0fc1b700))
* **user-input:** alert when sessions need user input ([#220](https://github.com/constructorfleet/omo-webchat/issues/220)) ([6b581ec](https://github.com/constructorfleet/omo-webchat/commit/6b581ecfa64ea9a72bc211185f492b01c29d1ffb))

## [0.18.0](https://github.com/constructorfleet/omo-webchat/compare/v0.17.0...v0.18.0) (2026-12-16)


### Features

* add project-local Biome LSP support ([#207](https://github.com/constructorfleet/omo-webchat/issues/207)) ([5468c76](https://github.com/constructorfleet/omo-webchat/commit/5468c769173f318134025f63faf055093b51aa04))
* copy turns, blocks and whole threads with a highlighted scope and deep links ([#202](https://github.com/constructorfleet/omo-webchat/issues/202)) ([3933779](https://github.com/constructorfleet/omo-webchat/commit/3933779b0665f2e1dbddc1cc5e8dd1014c10eb30))
* **frontend:** polish UI motion and loading states ([#206](https://github.com/constructorfleet/omo-webchat/issues/206)) ([d535bdf](https://github.com/constructorfleet/omo-webchat/commit/d535bdf19ebd07eb195a2ac61f78390a842111f4))
* **omo-config:** make the config form's structure, toggles and counts self-explanatory ([#204](https://github.com/constructorfleet/omo-webchat/issues/204)) ([951b853](https://github.com/constructorfleet/omo-webchat/commit/951b8534abe6e803c2c591138c3ff94e8dc0c193))
* unify dialog styling and responsive layout ([#205](https://github.com/constructorfleet/omo-webchat/issues/205)) ([7128315](https://github.com/constructorfleet/omo-webchat/commit/712831585b76163561a3fc8618120a8f7ede91a1))

## [0.17.0](https://github.com/constructorfleet/omo-webchat/compare/v0.16.0...v0.17.0) (2026-12-16)


### Features

* project hooks that report repository state when a chat session starts ([#197](https://github.com/constructorfleet/omo-webchat/issues/197)) ([4aaa730](https://github.com/constructorfleet/omo-webchat/commit/4aaa7302c6949d58bf782c1bbd5a7d20a0b0febd))


### Bug Fixes

* show a subagent's to-dos, processes and nested agents in the run panel ([#195](https://github.com/constructorfleet/omo-webchat/issues/195)) ([75ad0a8](https://github.com/constructorfleet/omo-webchat/commit/75ad0a8267e40a427cd411c88101456fb7b99f63)), refs [#193](https://github.com/constructorfleet/omo-webchat/issues/193)
* **supervisor:** kill what an engine leaves in its group when it exits ([#198](https://github.com/constructorfleet/omo-webchat/issues/198)) ([c4636f9](https://github.com/constructorfleet/omo-webchat/commit/c4636f9752fc728a1b0c4d8bbfa18620b47a1c53))

## [0.16.0](https://github.com/constructorfleet/omo-webchat/compare/v0.15.0...v0.16.0) (2026-12-16)


### Features

* **frontend:** icon subagent open button, nested run-panel to-dos, no sidebar placed dot ([#188](https://github.com/constructorfleet/omo-webchat/issues/188)) ([499bd48](https://github.com/constructorfleet/omo-webchat/commit/499bd480dc5beff3f9e80ec4263c321b332ab877))
* **frontend:** show the provider/model on subagent cards, rows and transcripts ([#185](https://github.com/constructorfleet/omo-webchat/issues/185)) ([eb50cc1](https://github.com/constructorfleet/omo-webchat/commit/eb50cc1d059225144c5131fad4663b41b7e296af))
* web terminal for user homes and projects, root shells for admins ([#194](https://github.com/constructorfleet/omo-webchat/issues/194)) ([40adaac](https://github.com/constructorfleet/omo-webchat/commit/40adaaccdfde3722ec492e0b799d54d702da614b))


### Bug Fixes

* **frontend:** red inline trash for folders and full-size file action icons ([#187](https://github.com/constructorfleet/omo-webchat/issues/187)) ([0d33d97](https://github.com/constructorfleet/omo-webchat/commit/0d33d976827c7f2b8748412fbb7dcc1c1905d636))
* **frontend:** retry chat media fetch while the engine stores a live image ([#189](https://github.com/constructorfleet/omo-webchat/issues/189)) ([b642062](https://github.com/constructorfleet/omo-webchat/commit/b6420628c8ce492a497e8ab3e52cf9252faffe57))
* keep process output after exit and title the run dialog by id, kind, status and duration ([#184](https://github.com/constructorfleet/omo-webchat/issues/184)) ([e4498a5](https://github.com/constructorfleet/omo-webchat/commit/e4498a540c9cf32353791ec2274c66e2be5abfd2))
* LSP settings reach omo, and the image ships language servers ([#192](https://github.com/constructorfleet/omo-webchat/issues/192)) ([e45242e](https://github.com/constructorfleet/omo-webchat/commit/e45242ed3764319562c20d8a023cff59bdecc862))
* **supervisor:** clear stale omo session claims before an engine starts ([#191](https://github.com/constructorfleet/omo-webchat/issues/191)) ([5ec299a](https://github.com/constructorfleet/omo-webchat/commit/5ec299a344f73552c8ac56d22d2e6d606a5a25d9))

## [0.15.0](https://github.com/constructorfleet/omo-webchat/compare/v0.14.0...v0.15.0) (2026-12-15)


### Features

* **frontend:** Models settings tab that toggles exclude_models ([#178](https://github.com/constructorfleet/omo-webchat/issues/178)) ([f1048f4](https://github.com/constructorfleet/omo-webchat/commit/f1048f468abc12489f578ca84f89f1f283b6f616))
* **frontend:** open links outside the app in a new tab ([#180](https://github.com/constructorfleet/omo-webchat/issues/180)) ([9d37e48](https://github.com/constructorfleet/omo-webchat/commit/9d37e48cff3760426462800567d9968440ef4e81))
* **frontend:** show schema field descriptions in the OmO config form ([#181](https://github.com/constructorfleet/omo-webchat/issues/181)) ([95d4b2d](https://github.com/constructorfleet/omo-webchat/commit/95d4b2d01ff9867b8788bbd59f379ed9338152c8))


### Bug Fixes

* **frontend:** give the composer capsule 12px inner padding ([#183](https://github.com/constructorfleet/omo-webchat/issues/183)) ([07de5aa](https://github.com/constructorfleet/omo-webchat/commit/07de5aa2b9892deb7530466cdc63fdeaa58d7523))
* **frontend:** keep the sidebar footer off the window's bottom edge ([#176](https://github.com/constructorfleet/omo-webchat/issues/176)) ([ec42eb7](https://github.com/constructorfleet/omo-webchat/commit/ec42eb76f8546dfcee15da0d805926b9f171791c))
* **frontend:** show each provider's sign-in flow inside its own card ([#177](https://github.com/constructorfleet/omo-webchat/issues/177)) ([21d8d5c](https://github.com/constructorfleet/omo-webchat/commit/21d8d5cf4953cbe6c42d9f67aae2958c46a17436))


### Performance Improvements

* bound history replay and browser memory for large chats ([#182](https://github.com/constructorfleet/omo-webchat/issues/182)) ([4481c59](https://github.com/constructorfleet/omo-webchat/commit/4481c59c05c4e5533d4d9809469ac6c30803d044))

## [0.14.0](https://github.com/constructorfleet/omo-webchat/compare/v0.13.0...v0.14.0) (2026-12-15)


### Features

* **frontend:** composer footer with separate model and thinking controls ([#136](https://github.com/constructorfleet/omo-webchat/issues/136)) ([#175](https://github.com/constructorfleet/omo-webchat/issues/175)) ([902d880](https://github.com/constructorfleet/omo-webchat/commit/902d88056b99baecf43a2da83e4e1f1c53d8054a))
* **frontend:** shared sidebar section headings and session state filter ([#137](https://github.com/constructorfleet/omo-webchat/issues/137)) ([#173](https://github.com/constructorfleet/omo-webchat/issues/173)) ([9ce19cc](https://github.com/constructorfleet/omo-webchat/commit/9ce19ccf74c633f76e8c874a28ccf456b11d63c9))

## [0.13.0](https://github.com/constructorfleet/omo-webchat/compare/v0.12.1...v0.13.0) (2026-12-15)


### Features

* **files:** home files in Settings and system files in the admin console ([#139](https://github.com/constructorfleet/omo-webchat/issues/139)) ([#169](https://github.com/constructorfleet/omo-webchat/issues/169)) ([43526dd](https://github.com/constructorfleet/omo-webchat/commit/43526dd1ac3415602f5549356a7138118b70fdab))
* **frontend:** tool call-out dialog, two-row chat header, styled send-error banner ([#150](https://github.com/constructorfleet/omo-webchat/issues/150), [#166](https://github.com/constructorfleet/omo-webchat/issues/166), [#147](https://github.com/constructorfleet/omo-webchat/issues/147)) ([#172](https://github.com/constructorfleet/omo-webchat/issues/172)) ([23cef70](https://github.com/constructorfleet/omo-webchat/commit/23cef70934abf5db1fd92cd1de1463c78f0849e5))

## [0.12.1](https://github.com/constructorfleet/omo-webchat/compare/v0.12.0...v0.12.1) (2026-12-15)


### Bug Fixes

* **frontend:** redesign the omo config form ([#128](https://github.com/constructorfleet/omo-webchat/issues/128)) ([#165](https://github.com/constructorfleet/omo-webchat/issues/165)) ([af9bf1a](https://github.com/constructorfleet/omo-webchat/commit/af9bf1ac1f7ae6bf62f94fc1bba78859779df01e))
* **tool-auth:** load the catalog and move it to Settings &gt; Tooling ([#167](https://github.com/constructorfleet/omo-webchat/issues/167)) ([e94c9e1](https://github.com/constructorfleet/omo-webchat/commit/e94c9e1037cd0651b4f98bbed165841ac89d62bb)), refs [#164](https://github.com/constructorfleet/omo-webchat/issues/164)

## [0.12.0](https://github.com/constructorfleet/omo-webchat/compare/v0.11.3...v0.12.0) (2026-12-14)


### Features

* **release:** add exact-artifact recovery dispatch ([#159](https://github.com/constructorfleet/omo-webchat/issues/159)) ([8bb3f12](https://github.com/constructorfleet/omo-webchat/commit/8bb3f12a06ac9098b89a58675913b009c8c2597b))


### Bug Fixes

* **release:** compare recovery receipt with real newlines ([#161](https://github.com/constructorfleet/omo-webchat/issues/161)) ([343a8b6](https://github.com/constructorfleet/omo-webchat/commit/343a8b6b7298d7e023fe03276e6a6685b7a2d747))
* **release:** verify recovery in original source worktree ([#162](https://github.com/constructorfleet/omo-webchat/issues/162)) ([03f6967](https://github.com/constructorfleet/omo-webchat/commit/03f696706bcabdf9f8226e4fabce56003e7282ab))

## [0.11.3](https://github.com/constructorfleet/omo-webchat/compare/v0.11.2...v0.11.3) (2026-12-14)


### Bug Fixes

* **release:** resume after ambiguous npm publish ([#157](https://github.com/constructorfleet/omo-webchat/issues/157)) ([e306c4c](https://github.com/constructorfleet/omo-webchat/commit/e306c4ceae6ce18b7145cfd81a7341c34f088dbe))

## [0.11.2](https://github.com/constructorfleet/omo-webchat/compare/v0.11.1...v0.11.2) (2026-12-14)


### Bug Fixes

* **omorpc:** validate key record against RPC peer ([#155](https://github.com/constructorfleet/omo-webchat/issues/155)) ([5c51f7a](https://github.com/constructorfleet/omo-webchat/commit/5c51f7ab060b1b9b8a20e438c634c24b1f8ccfc4))

## [0.11.1](https://github.com/constructorfleet/omo-webchat/compare/v0.11.0...v0.11.1) (2026-12-14)


### Bug Fixes

* **omorpc:** resolve Senpi host from package bin ([#153](https://github.com/constructorfleet/omo-webchat/issues/153)) ([0e6e8b5](https://github.com/constructorfleet/omo-webchat/commit/0e6e8b579c0391bb3e1b19ba54d94c487924f070))

## [0.11.0](https://github.com/constructorfleet/omo-webchat/compare/v0.10.0...v0.11.0) (2026-12-13)


### Features

* **admin:** add secure omo update controls ([#152](https://github.com/constructorfleet/omo-webchat/issues/152)) ([fd9972f](https://github.com/constructorfleet/omo-webchat/commit/fd9972fda6ca175982d1e4c6d34ff30a2f9f02b5)), closes [#151](https://github.com/constructorfleet/omo-webchat/issues/151)
* **frontend:** open the admin console straight from the account menu ([#127](https://github.com/constructorfleet/omo-webchat/issues/127)) ([c769eaa](https://github.com/constructorfleet/omo-webchat/commit/c769eaaa6c8f25ba1adacaa072d6668c77289368))


### Bug Fixes

* **api:** keep provider credential writes working without engine attachment commands ([#126](https://github.com/constructorfleet/omo-webchat/issues/126)) ([88c10d0](https://github.com/constructorfleet/omo-webchat/commit/88c10d06bc7c0e80fa2a37d805a064b2068f1d4b))

## [0.10.0](https://github.com/constructorfleet/omo-webchat/compare/v0.9.0...v0.10.0) (2026-12-12)


### Features

* **frontend:** split tooling by scope and give MCP and LSP real editors ([#124](https://github.com/constructorfleet/omo-webchat/issues/124)) ([beb1892](https://github.com/constructorfleet/omo-webchat/commit/beb18929e038bf2614adc83587572dbaf16ab926))

## [0.9.0](https://github.com/constructorfleet/omo-webchat/compare/v0.8.0...v0.9.0) (2026-12-12)


### Features

* **frontend:** give OmO config Form mode the app card language ([#118](https://github.com/constructorfleet/omo-webchat/issues/118)) ([1d84010](https://github.com/constructorfleet/omo-webchat/commit/1d84010e8f47f8c0075e9d999192e366d414bffd))
* **settings:** add default OmO config for new users and providers ([#114](https://github.com/constructorfleet/omo-webchat/issues/114)) ([956a2d5](https://github.com/constructorfleet/omo-webchat/commit/956a2d5f7ac8c51121f3d6e67f86a4c96cb33cf1))


### Bug Fixes

* **frontend:** make provider actions obvious icon buttons ([#120](https://github.com/constructorfleet/omo-webchat/issues/120)) ([86ff65b](https://github.com/constructorfleet/omo-webchat/commit/86ff65be53bf49dba19e91a87b41a9fb7dec415d))
* **frontend:** make the gear the account menu opener ([#122](https://github.com/constructorfleet/omo-webchat/issues/122)) ([40abe9e](https://github.com/constructorfleet/omo-webchat/commit/40abe9e32279c999f795a71b5e2469ae920ce439))
* **frontend:** raise default type size and muted text contrast ([#117](https://github.com/constructorfleet/omo-webchat/issues/117)) ([56c9491](https://github.com/constructorfleet/omo-webchat/commit/56c949178fc9b35f8f2b15e52faa2c41b3b0a1a9)), closes [#116](https://github.com/constructorfleet/omo-webchat/issues/116)
* **frontend:** repair merged integration contracts ([#112](https://github.com/constructorfleet/omo-webchat/issues/112)) ([976b9b8](https://github.com/constructorfleet/omo-webchat/commit/976b9b8f7ca55383720ea01453e26f6660f7be64))

## [0.8.0](https://github.com/constructorfleet/omo-webchat/compare/v0.7.0...v0.8.0) (2026-12-12)


### Features

* **frontend:** align chat pane interactions ([#110](https://github.com/constructorfleet/omo-webchat/issues/110)) ([b50e280](https://github.com/constructorfleet/omo-webchat/commit/b50e2804e6397caeda30726cf21c2d8b500e2da6))
* **frontend:** enhance settings experience ([#105](https://github.com/constructorfleet/omo-webchat/issues/105)) ([343d060](https://github.com/constructorfleet/omo-webchat/commit/343d060eea7ad60432e56892e792d666f7429833))
* **frontend:** expose subagent parent brief ([#107](https://github.com/constructorfleet/omo-webchat/issues/107)) ([f0dabe9](https://github.com/constructorfleet/omo-webchat/commit/f0dabe95adb2cbda299a9d09860cb3cc7bdb9087))
* **frontend:** render eval summaries and source ([#85](https://github.com/constructorfleet/omo-webchat/issues/85)) ([5d2d3df](https://github.com/constructorfleet/omo-webchat/commit/5d2d3dfabd155e33aab110b086b6cd3e1f9ed701))
* **settings:** manage native MCP and LSP files ([#97](https://github.com/constructorfleet/omo-webchat/issues/97)) ([0533c45](https://github.com/constructorfleet/omo-webchat/commit/0533c4565ec03470c9d506bb8c2ad9a794be8646))


### Bug Fixes

* **frontend:** constrain user menu to viewport ([#102](https://github.com/constructorfleet/omo-webchat/issues/102)) ([5546b43](https://github.com/constructorfleet/omo-webchat/commit/5546b438261e1b7b8b9fea34b7e6727a95fa2696))
* **frontend:** correct run panel presentation ([#106](https://github.com/constructorfleet/omo-webchat/issues/106)) ([7c588c4](https://github.com/constructorfleet/omo-webchat/commit/7c588c438b42dba9f2ca4f21cbbeb60b8290f5fd))
* **frontend:** declutter subagent transcript header ([#108](https://github.com/constructorfleet/omo-webchat/issues/108)) ([cafa92c](https://github.com/constructorfleet/omo-webchat/commit/cafa92c2be60f319bf1a88fded8319bd575d5c3c))
* **frontend:** increase dark metadata contrast ([#109](https://github.com/constructorfleet/omo-webchat/issues/109)) ([ce18275](https://github.com/constructorfleet/omo-webchat/commit/ce18275cd8e92be6a9acade9e6a28bf11121ab47))
* **frontend:** remove duplicate Markdown copy button ([#75](https://github.com/constructorfleet/omo-webchat/issues/75)) ([e927ae3](https://github.com/constructorfleet/omo-webchat/commit/e927ae36bc09afbe1e07b800ee377391cdcbc8b4)), closes [#70](https://github.com/constructorfleet/omo-webchat/issues/70)
* honor turn display in subagent transcripts ([#101](https://github.com/constructorfleet/omo-webchat/issues/101)) ([ee882c4](https://github.com/constructorfleet/omo-webchat/commit/ee882c4b242b3d59d6f1dd37ea164cca312c6a2e))
* open project files dialog from chat header ([#103](https://github.com/constructorfleet/omo-webchat/issues/103)) ([d796bf4](https://github.com/constructorfleet/omo-webchat/commit/d796bf48be8af730e14a8ffc4f078faa0d835674))
* **providers:** stabilize Anthropic identities ([#93](https://github.com/constructorfleet/omo-webchat/issues/93)) ([41bd2f2](https://github.com/constructorfleet/omo-webchat/commit/41bd2f2a18ac01b6184a401d697a2ab08c89c88c))
* **run-panel:** complete agent and todo interactions ([#104](https://github.com/constructorfleet/omo-webchat/issues/104)) ([e1183d2](https://github.com/constructorfleet/omo-webchat/commit/e1183d2ce48bfba34497876de6cb846fa40bf6fe))

## [0.7.0](https://github.com/constructorfleet/omo-webchat/compare/v0.6.0...v0.7.0) (2026-12-11)


### Features

* add RJSF-powered omo config form ([#56](https://github.com/constructorfleet/omo-webchat/issues/56)) ([1bd1455](https://github.com/constructorfleet/omo-webchat/commit/1bd145521705dd1aaa61de5d2287e3cd957b1500)), closes [#39](https://github.com/constructorfleet/omo-webchat/issues/39)
* **auth:** display OIDC avatar claims ([#64](https://github.com/constructorfleet/omo-webchat/issues/64)) ([0de7301](https://github.com/constructorfleet/omo-webchat/commit/0de73017470f550c0801f56895cb24c8eb1315c3)), closes [#59](https://github.com/constructorfleet/omo-webchat/issues/59)
* browse session and agent worktrees ([#78](https://github.com/constructorfleet/omo-webchat/issues/78)) ([acd2617](https://github.com/constructorfleet/omo-webchat/commit/acd26174174d2f56c8eb0fd966753bd609491d54)), closes [#72](https://github.com/constructorfleet/omo-webchat/issues/72)
* **frontend:** align chat UI with issue 60 ([#73](https://github.com/constructorfleet/omo-webchat/issues/73)) ([8172cf9](https://github.com/constructorfleet/omo-webchat/commit/8172cf9b2d9cfa13549dcb72041834291b644761))
* **omo-config:** add dynamic model values ([#77](https://github.com/constructorfleet/omo-webchat/issues/77)) ([1f6979e](https://github.com/constructorfleet/omo-webchat/commit/1f6979e2a488eddad31de88950bc857be82b8e70)), closes [#58](https://github.com/constructorfleet/omo-webchat/issues/58)
* **settings:** add user-level omo config editor ([#71](https://github.com/constructorfleet/omo-webchat/issues/71)) ([cb89f42](https://github.com/constructorfleet/omo-webchat/commit/cb89f42a391ab8e2916355edcc8e26310c171b00)), closes [#65](https://github.com/constructorfleet/omo-webchat/issues/65)
* **settings:** edit agent settings, including retry fallback chains ([#80](https://github.com/constructorfleet/omo-webchat/issues/80)) ([6cedb70](https://github.com/constructorfleet/omo-webchat/commit/6cedb70108c14ac8ce34c53270d429bb2085a336))
* **settings:** expose user turn display preferences ([#76](https://github.com/constructorfleet/omo-webchat/issues/76)) ([84cb0cb](https://github.com/constructorfleet/omo-webchat/commit/84cb0cb8078ba601b3663b8202d718dc11c28755)), closes [#66](https://github.com/constructorfleet/omo-webchat/issues/66)


### Bug Fixes

* **api:** free provider reservation before the engine lease ([#81](https://github.com/constructorfleet/omo-webchat/issues/81)) ([3cd4b5d](https://github.com/constructorfleet/omo-webchat/commit/3cd4b5dc7afdb35c0ab3709624184e670776a0fc))
* **auth:** use omo provider methods and retain login errors ([#74](https://github.com/constructorfleet/omo-webchat/issues/74)) ([9b1135f](https://github.com/constructorfleet/omo-webchat/commit/9b1135f0c6894d6322eef13c2225185d673bc9c2)), closes [#62](https://github.com/constructorfleet/omo-webchat/issues/62)
* **frontend:** keep run panel inline with chat pane ([#57](https://github.com/constructorfleet/omo-webchat/issues/57)) ([f554953](https://github.com/constructorfleet/omo-webchat/commit/f554953fb97200e00b429fd4ec3293103eadeb90))
* **split:** render live DAGs and keep popup controls inside the dialog ([#79](https://github.com/constructorfleet/omo-webchat/issues/79)) ([a95db05](https://github.com/constructorfleet/omo-webchat/commit/a95db053029f1e50003828b8b600aeee217994e6))

## [0.6.0](https://github.com/constructorfleet/omo-webchat/compare/v0.5.0...v0.6.0) (2026-12-11)


### Features

* add native GitHub device authorization ([#53](https://github.com/constructorfleet/omo-webchat/issues/53)) ([f5ed74b](https://github.com/constructorfleet/omo-webchat/commit/f5ed74b1bdd08372e5f490d5f44694df879b15b4)), closes [#42](https://github.com/constructorfleet/omo-webchat/issues/42)
* add resizable sidebar and harden Devin OAuth ([#49](https://github.com/constructorfleet/omo-webchat/issues/49)) ([ee8518f](https://github.com/constructorfleet/omo-webchat/commit/ee8518fb681eac25a2700a9f44f579ab2d462bed))
* **frontend:** redesign account menu and settings ([#50](https://github.com/constructorfleet/omo-webchat/issues/50)) ([ef24709](https://github.com/constructorfleet/omo-webchat/commit/ef2470924e14de5858838c8a5b1b6264db46ca64))
* persistent turn display settings and copy actions ([#43](https://github.com/constructorfleet/omo-webchat/issues/43)) ([04d98a7](https://github.com/constructorfleet/omo-webchat/commit/04d98a7fcb07c67cfe27fd6b4fceaa109886d512))


### Bug Fixes

* **api:** discover persisted subagent transcripts ([#54](https://github.com/constructorfleet/omo-webchat/issues/54)) ([74bfe39](https://github.com/constructorfleet/omo-webchat/commit/74bfe390abda2a4e8019a0a32b1b22d5cb7240ee))
* center chat with Run sidebar ([#48](https://github.com/constructorfleet/omo-webchat/issues/48)) ([17e13b6](https://github.com/constructorfleet/omo-webchat/commit/17e13b614572b081ef6f2f1c88d1c9812d94d0db)), closes [#37](https://github.com/constructorfleet/omo-webchat/issues/37)
* clarify Claude subscription and API provider labels ([#47](https://github.com/constructorfleet/omo-webchat/issues/47)) ([d732252](https://github.com/constructorfleet/omo-webchat/commit/d732252bc3a06a609faf4b9b2b0f43068ad16851))
* widen project overflow menu ([#52](https://github.com/constructorfleet/omo-webchat/issues/52)) ([ed626e2](https://github.com/constructorfleet/omo-webchat/commit/ed626e2d8e81cd9f5f878409a836feb759fb4ce1)), closes [#38](https://github.com/constructorfleet/omo-webchat/issues/38)

## [0.5.0](https://github.com/constructorfleet/omo-webchat/compare/v0.4.0...v0.5.0) (2026-12-11)


### Features

* authenticate baked-in developer tools ([#29](https://github.com/constructorfleet/omo-webchat/issues/29)) ([902037d](https://github.com/constructorfleet/omo-webchat/commit/902037db7dd729430da2d535fa220d7c531af309))
* **container:** rootless podman and virtual display per user ([#21](https://github.com/constructorfleet/omo-webchat/issues/21)) ([34b9ab8](https://github.com/constructorfleet/omo-webchat/commit/34b9ab8228c9e28f8ab244808a4341502eb26169))
* **docker:** ship language toolchains and Playwright in the image ([#33](https://github.com/constructorfleet/omo-webchat/issues/33)) ([ec3dd5c](https://github.com/constructorfleet/omo-webchat/commit/ec3dd5ca78002c34a82fa1922e0e6bae8bc43419))
* **frontend:** add run activity sidebar ([#31](https://github.com/constructorfleet/omo-webchat/issues/31)) ([7b34b23](https://github.com/constructorfleet/omo-webchat/commit/7b34b23c5abc6599d188333953e684bf1ca7dd00)), closes [#23](https://github.com/constructorfleet/omo-webchat/issues/23)
* **frontend:** expose native skill commands ([#22](https://github.com/constructorfleet/omo-webchat/issues/22)) ([54b2e6d](https://github.com/constructorfleet/omo-webchat/commit/54b2e6dd02f5df87610b2faa286654827fd52792))
* **frontend:** tidy sidebar workspace header and project actions ([#36](https://github.com/constructorfleet/omo-webchat/issues/36)) ([9980983](https://github.com/constructorfleet/omo-webchat/commit/99809831c87c58f6791375ca9e413c04fc179132)), closes [#24](https://github.com/constructorfleet/omo-webchat/issues/24)
* live subagent transcript viewer with breadcrumbs ([#35](https://github.com/constructorfleet/omo-webchat/issues/35)) ([a1e3be3](https://github.com/constructorfleet/omo-webchat/commit/a1e3be368045b37c09dc6a3bb0d69087f10bb769))
* observe and terminate conversation processes ([#34](https://github.com/constructorfleet/omo-webchat/issues/34)) ([b0c3584](https://github.com/constructorfleet/omo-webchat/commit/b0c3584f5ce4510a55d7c9db9daecac5fadce745)), closes [#27](https://github.com/constructorfleet/omo-webchat/issues/27)
* **omo-config:** edit user and project omo.jsonc in a Monaco editor ([#19](https://github.com/constructorfleet/omo-webchat/issues/19)) ([112aab0](https://github.com/constructorfleet/omo-webchat/commit/112aab0941a6043ea8b132c37dc30baf81921b42))


### Bug Fixes

* keep session access and ready projects across restarts ([#32](https://github.com/constructorfleet/omo-webchat/issues/32)) ([e7d0a1d](https://github.com/constructorfleet/omo-webchat/commit/e7d0a1d0bd626405a9ee4252d1d87d848185b281))
* **providers:** open the sign-in tab only once its URL is known ([#16](https://github.com/constructorfleet/omo-webchat/issues/16)) ([f1aead5](https://github.com/constructorfleet/omo-webchat/commit/f1aead5f650194621f87d28b52b9332a2c51cb2e))
* **release:** wait for npm tarball propagation instead of failing on 404 ([#17](https://github.com/constructorfleet/omo-webchat/issues/17)) ([0ff9e90](https://github.com/constructorfleet/omo-webchat/commit/0ff9e9097df69ee438f52d406c8c9b5cdf54bda3))

## [0.4.0](https://github.com/constructorfleet/omo-webchat/compare/v0.3.0...v0.4.0) (2026-12-10)


### Features

* clone projects from git, manage user tools, rework admin console ([eddde66](https://github.com/constructorfleet/omo-webchat/commit/eddde66188a5c6a18eb85465725afa1175fddfcc))
* clone projects from git, user tools, admin UX; fix shared git installs ([4d6b761](https://github.com/constructorfleet/omo-webchat/commit/4d6b761d5c33924c5c9ccf784a6297123c6339bb))


### Bug Fixes

* **providers:** show only the sign-in methods each provider offers ([6a7e9e1](https://github.com/constructorfleet/omo-webchat/commit/6a7e9e146c09e62d4bb54ca46aff9096e63dfae2))
* **providers:** show only the sign-in methods each provider offers ([6e5f539](https://github.com/constructorfleet/omo-webchat/commit/6e5f539bc11e6497dd0d872bdc8027ce298d93b8))
* **resources:** publish shared git installs instead of renaming onto parent ([d87db16](https://github.com/constructorfleet/omo-webchat/commit/d87db164edebdfbe1237ecb7fe8a6532b517407e))

## [0.3.0](https://github.com/constructorfleet/omo-webchat/compare/v0.2.1...v0.3.0) (2026-12-09)


### Features

* **image:** ship developer CLIs and put ~/.local/bin on the engine PATH ([55d1a2a](https://github.com/constructorfleet/omo-webchat/commit/55d1a2a7ae72cbb086fe2e1048eeeceb881037a5))
* per-user SSH keys, developer CLIs in the image, and SSH Git installs ([d47d7fa](https://github.com/constructorfleet/omo-webchat/commit/d47d7fa8c4dd2c8d0e6f31671b194052583c0f89))
* **resources:** accept SSH Git URLs for personal skill and package installs ([8d7501d](https://github.com/constructorfleet/omo-webchat/commit/8d7501d59f2f210c1591620879b11c8412200d95))
* **ssh-keys:** let each user generate or import SSH keys ([f1786ec](https://github.com/constructorfleet/omo-webchat/commit/f1786ec56051faae75ae8eb183bc334749c6a95c))


### Bug Fixes

* **api:** keep localhost-callback provider logins open for pasted redirects ([93880d7](https://github.com/constructorfleet/omo-webchat/commit/93880d721a1b8c3023a8a6163b265e70f5b88e4a))
* let subscription providers sign in from the multi-user deployment ([7ddeed1](https://github.com/constructorfleet/omo-webchat/commit/7ddeed1c69f554536fb113f32001b6b27dae881c))
* **providers:** show sign-in prompts raised before the login URL ([95afef7](https://github.com/constructorfleet/omo-webchat/commit/95afef702d011e625a2ef95d4a43f6d10af6ec88))

## [0.2.1](https://github.com/constructorfleet/omo-webchat/compare/v0.2.0...v0.2.1) (2026-12-08)


### Bug Fixes

* **npm:** publish under [@constructorfleet](https://github.com/constructorfleet) and drop the redundant image job ([2a3422f](https://github.com/constructorfleet/omo-webchat/commit/2a3422ff7ef2962fc8c9744f019baa5d699a0d34))
* **npm:** publish under the [@constructorfleet](https://github.com/constructorfleet) scope ([d6cba24](https://github.com/constructorfleet/omo-webchat/commit/d6cba248c76f9cbd38e6e792933a2f6515db5e60))
* **session:** detect same-length session file rewrites during queue inspection ([abe0b9d](https://github.com/constructorfleet/omo-webchat/commit/abe0b9d163d4907520dc811cb27a74eda3ec9ef0))

## [0.2.0](https://github.com/constructorfleet/omo-webchat/compare/v0.1.0...v0.2.0) (2026-12-08)


### Features

* **accounts:** provision per-user OS accounts ([9b5e594](https://github.com/constructorfleet/omo-webchat/commit/9b5e594ec7960c83b659db118a542d8b2b7dccfb))
* **accounts:** sync project folders, groups, ACLs and engines ([a88869f](https://github.com/constructorfleet/omo-webchat/commit/a88869f58dac878e16d6b42f1eaf9f8da219bc6c))
* add multi-user mode and release-please GHCR publishing ([5c729f9](https://github.com/constructorfleet/omo-webchat/commit/5c729f934bdda0f26bdf033ca2474281d8fefed1))
* **api:** activate daemon sessions from the workspace list ([f8677ac](https://github.com/constructorfleet/omo-webchat/commit/f8677ac74307054b2cb34da7bec1de6113998619))
* **api:** add teams and team project grants ([7ba8d4f](https://github.com/constructorfleet/omo-webchat/commit/7ba8d4f27f3b866c061a5ed60ce0ecc1da2a0bce))
* **api:** auto-enroll daemon sessions as ordinary chats ([413bdfb](https://github.com/constructorfleet/omo-webchat/commit/413bdfb6ea7e889f5890b2be805cdebdce808290))
* **api:** confine non-admin file access to project folders ([6ca22d4](https://github.com/constructorfleet/omo-webchat/commit/6ca22d402c8dc61eabbdd9359b6f5906d715a6c1))
* **api:** confine non-admin file access to project folders ([e676b79](https://github.com/constructorfleet/omo-webchat/commit/e676b799679c5e6693fd1eb578753e495fcd59f1))
* **api:** enforce project roles through a declared route table ([7621028](https://github.com/constructorfleet/omo-webchat/commit/7621028a2e9d36c9bf4ad154c3b9255b51db4594))
* **api:** enroll and restart across user engines ([772974d](https://github.com/constructorfleet/omo-webchat/commit/772974df230afa63deb41a2e7ffb74c04d36b1c0))
* **api:** expose chat ownership and participants ([84c32e6](https://github.com/constructorfleet/omo-webchat/commit/84c32e6f9e7d0d3abb1a25afc51812a8d2ae7758))
* **api:** filter catalogs by project access ([c19412c](https://github.com/constructorfleet/omo-webchat/commit/c19412cb0aaefabe5bf5a2e43db9a4e8b57703ed))
* **api:** import a legacy install into multi-user mode ([a9e1974](https://github.com/constructorfleet/omo-webchat/commit/a9e1974a3b5759b0f8148fc8e7847a6c272ea00e))
* **api:** invite people by email or one-time link ([5d07b56](https://github.com/constructorfleet/omo-webchat/commit/5d07b5647bb02372f4c48dfd54a83d231e405182))
* **api:** let admins manage users ([8a7fdf6](https://github.com/constructorfleet/omo-webchat/commit/8a7fdf6806a8459165f3d98a19f9a38e8393c46c))
* **api:** let owners take over chats ([716d4ed](https://github.com/constructorfleet/omo-webchat/commit/716d4ed322cd97507a9dc42d92c3eda3669c2bae))
* **api:** let users create non-overlapping projects they own ([90d9300](https://github.com/constructorfleet/omo-webchat/commit/90d9300a199413878a6bc0c06f3cb51c5d07077a))
* **api:** list workspace daemon sessions and attach the same route ([bc61488](https://github.com/constructorfleet/omo-webchat/commit/bc61488b21382cf1b9a13436bbb59614227180fb))
* **api:** manage project members and ownership ([20490a6](https://github.com/constructorfleet/omo-webchat/commit/20490a6f33296e45b6f83b24b6c9d69833d10d1a))
* **api:** serve on-demand older-history pages over REST ([4a06654](https://github.com/constructorfleet/omo-webchat/commit/4a06654b3535260c4972a9f10d8e9047b09cddb6))
* **api:** show unattached daemon sessions' work in the live feed ([d64e6db](https://github.com/constructorfleet/omo-webchat/commit/d64e6db01e8858430fd1c6764395b98edf1ae1af))
* **api:** store layout per user ([409a6f0](https://github.com/constructorfleet/omo-webchat/commit/409a6f01b3358cf7a8150cdb5c66ff7da345a89b))
* **api:** unify daemon sessions into the workspace list ([a84a598](https://github.com/constructorfleet/omo-webchat/commit/a84a598900a177a358018509f6e48404fc83e28b))
* **api:** wire identity store and migrate single-user state ([f788099](https://github.com/constructorfleet/omo-webchat/commit/f7880994aa33176c931ad5cb85ee6db3c3fbdd80))
* **api:** wire identity store and migrate single-user state ([06ced94](https://github.com/constructorfleet/omo-webchat/commit/06ced944a424e786ddbfdc9ba738718a3e686c32))
* **auth:** add OIDC sign-in with PKCE ([602ff31](https://github.com/constructorfleet/omo-webchat/commit/602ff31ee85ead09f72792005cc89c17eb2de64c))
* **auth:** add OIDC sign-in with PKCE ([4f11bb2](https://github.com/constructorfleet/omo-webchat/commit/4f11bb252664bbfcee3a76042efab6e7c2107608))
* **auth:** bind session tokens to users ([b6cc386](https://github.com/constructorfleet/omo-webchat/commit/b6cc3865117b7aa9233e90d7162acae9c169ab29))
* auto-enroll daemon sessions as workspace chats ([a0d3a42](https://github.com/constructorfleet/omo-webchat/commit/a0d3a42bc99660961ee033d2f172cf38bd97dbfb))
* auto-list shared daemon sessions per workspace ([b0187f6](https://github.com/constructorfleet/omo-webchat/commit/b0187f6f17e8f19f6c6bdcc5a9f4eb425c68df57))
* **chat:** add a tap-reachable steer control to the running composer ([fda7ae8](https://github.com/constructorfleet/omo-webchat/commit/fda7ae8951cd2cfab4becbdabebc4b1ac5171d5f))
* **chat:** add v4 history transport ([99e00d7](https://github.com/constructorfleet/omo-webchat/commit/99e00d73c80cb87242a9eb37d05ccc9138fe26f9))
* **chat:** attribute prompts in shared projects ([c6b0e28](https://github.com/constructorfleet/omo-webchat/commit/c6b0e2801caba722b0f85104d27750d8e08e7aa4))
* **chat:** attribute prompts in shared projects ([642a602](https://github.com/constructorfleet/omo-webchat/commit/642a602ac589ff53c855bd3ecb3a3d58b9d99ad2))
* **chat:** attribute prompts in shared projects ([824db20](https://github.com/constructorfleet/omo-webchat/commit/824db2046a091fd2ddd2e54f51ade74971fbf34d))
* **chat:** load older history on demand and bind live entry ids ([657ffa4](https://github.com/constructorfleet/omo-webchat/commit/657ffa4a83ffb4a76630abff9fd357ad4f1515ef))
* **chat:** make the steer line a confirmation and name the engine queue ([358e07c](https://github.com/constructorfleet/omo-webchat/commit/358e07c98bdaa3fe55c20cfaa613b6c475c123c6))
* **chat:** name the engine queue by steer or follow-up ([024e37c](https://github.com/constructorfleet/omo-webchat/commit/024e37c8772a10c4f877e84bf5613524b5b1b894))
* **chat:** on-demand history transcript view ([ab6745d](https://github.com/constructorfleet/omo-webchat/commit/ab6745dd9cc900bdd4b0e3ce836d0b7325d51fc4))
* **chat:** open a long session on its newest messages ([c8443af](https://github.com/constructorfleet/omo-webchat/commit/c8443afeeb0e56a5e0d76df82500f9f2940e0dfa))
* **chat:** open a long session on its newest messages ([93709be](https://github.com/constructorfleet/omo-webchat/commit/93709be1bd840bd6edbe6ada9e7e5dca4794837e))
* **chat:** paint a long session from its newest messages ([e6ca0b8](https://github.com/constructorfleet/omo-webchat/commit/e6ca0b8ddf0c18babc54a3bdb0a865c0afc2ed3d))
* **chat:** render the cold disk-tail preview until history commits ([20f75d8](https://github.com/constructorfleet/omo-webchat/commit/20f75d86862baafd73811374839bb0dde248b7df))
* **chat:** retire the steer line to a one-line send confirmation ([60390e6](https://github.com/constructorfleet/omo-webchat/commit/60390e6f0b318e447512563e55be60c9b388f91f))
* **chat:** show omo answer frames as answer chips and question tool rows ([39494a1](https://github.com/constructorfleet/omo-webchat/commit/39494a17888c810d688a4daaebbc91882462abf6))
* **chat:** structured questions in one panel, non-blocking questions inline ([5ee6f0b](https://github.com/constructorfleet/omo-webchat/commit/5ee6f0bb1049ca4150e838da4b62254f2313a8c6))
* **coldhistory:** add SkipWarm, StreamBefore, and index LRU cache ([dbe7a35](https://github.com/constructorfleet/omo-webchat/commit/dbe7a35f59c75bb2a1257d3ba9346ee54edcb7ce))
* **config:** add OIDC and multi-user settings ([1bb409a](https://github.com/constructorfleet/omo-webchat/commit/1bb409a36eae099fdeb4ce76fbdb8987c82c3e17))
* **contract:** add v4 entry.appended server frame ([3bdd281](https://github.com/constructorfleet/omo-webchat/commit/3bdd281ac1048f3b6e1aa0cacfbd3f1bd33aa6bd))
* **contract:** let a long session name its earlier history ([25862cd](https://github.com/constructorfleet/omo-webchat/commit/25862cd00b2fb05a786311b19c8ac11760345305))
* **credentials:** per-user providers and shared key proxy ([12ad896](https://github.com/constructorfleet/omo-webchat/commit/12ad896e794db5d721a6847f422e39d0af6a0b13))
* **engines:** run one omo engine per user ([1fa3e76](https://github.com/constructorfleet/omo-webchat/commit/1fa3e76b3a595e4d3a03081a03d03ac9c8330cba))
* **identity:** add users, teams, grants store and authorizer ([e46ffb7](https://github.com/constructorfleet/omo-webchat/commit/e46ffb7a13f53f7a2fbd6608388fa1cbfb06a627))
* **omorpc:** decode attached opens and optional no-reconnect ([9aef1ba](https://github.com/constructorfleet/omo-webchat/commit/9aef1bafc7e89baea5bfc21cb52f5fd66ee4c58b))
* **omorpc:** launch user engines through the supervisor ([a8f7714](https://github.com/constructorfleet/omo-webchat/commit/a8f77147dbd5b0b1374b286d825826fc2ae807f2))
* **privhelper:** add supervisor client ([f27e337](https://github.com/constructorfleet/omo-webchat/commit/f27e3371b98796bce3d126ed7128768346fa67b3))
* **privhelper:** add supervisor client ([0c6311b](https://github.com/constructorfleet/omo-webchat/commit/0c6311bb84479ad349127c24c6c2663c0e086471))
* **resources:** layer user, team and global skills and plugins ([52fada7](https://github.com/constructorfleet/omo-webchat/commit/52fada7610ceba6d1c0d5f04c8ccb8261a2e6707))
* **rpcwatch:** poll shared daemon sessions without opening them ([28d5ad6](https://github.com/constructorfleet/omo-webchat/commit/28d5ad63c5ccb49f417c588e73418207ddf5f656))
* **rpcwatch:** watch shared daemon sessions for the unified list ([9a6ef0b](https://github.com/constructorfleet/omo-webchat/commit/9a6ef0b4879fbc51c740988542fa41a3ddd51775))
* **session:** tail-only v4 hydrate and entry.appended frames ([a100aee](https://github.com/constructorfleet/omo-webchat/commit/a100aee3ed3cce5e4041dedbe050542a13f6e92d))
* **supervisor:** add allowlisted root supervisor ([9a54b06](https://github.com/constructorfleet/omo-webchat/commit/9a54b06eed03427f862f77c31482f56e3191ecaa))
* **ui:** activity shelf + DAG redesign — segmented tabs, timeline, living graph ([77f61b8](https://github.com/constructorfleet/omo-webchat/commit/77f61b8098856607bd062fe322f6edac955bacf6))
* **ui:** chat surface redesign — timeline, composer, header ([9f8bce5](https://github.com/constructorfleet/omo-webchat/commit/9f8bce517da2fe2f2cb0aef480592c3952160e98))
* **ui:** discover new sessions from live events instead of polling ([917e3e8](https://github.com/constructorfleet/omo-webchat/commit/917e3e8b0e8011d79007a7377a1043cfb8ee4422))
* **ui:** list live daemon sessions under each workspace ([4fd5ba7](https://github.com/constructorfleet/omo-webchat/commit/4fd5ba77eec18da3de054eb46bd6d9e6bf264ded))
* **ui:** overlay and control primitives with hidden-trigger focus return ([0319f15](https://github.com/constructorfleet/omo-webchat/commit/0319f15c8587adfeb09304aad63884684602e002))
* **ui:** redesign activity shelf and DAG ([fe34c2e](https://github.com/constructorfleet/omo-webchat/commit/fe34c2ed2ce7b41c200f20a681d123f6f2934ef7))
* **ui:** redesign chat surface ([8b36866](https://github.com/constructorfleet/omo-webchat/commit/8b36866fce20d13bcc7506dd40f487523173e717))
* **ui:** redesign shell and empty state ([d4ae96b](https://github.com/constructorfleet/omo-webchat/commit/d4ae96b5ab7a37e410d045c46a5a2ee9d36e4c88))
* **ui:** render daemon sessions as one list per workspace ([5087aeb](https://github.com/constructorfleet/omo-webchat/commit/5087aeb53ff6c212cfe2f0cdae1aa9f5ba2a3029))
* **ui:** show auto-enrolled daemon sessions on chat rows ([0eb71e1](https://github.com/constructorfleet/omo-webchat/commit/0eb71e12aab134677172babe716789b929a5f2e9))
* **ui:** tokenized file browser, editor, and system stats ([5b7bf1a](https://github.com/constructorfleet/omo-webchat/commit/5b7bf1a57eb6aa54c185b863c0fab66d57a355e0))
* **ui:** tokenized login and workspace wizard surfaces ([55e8882](https://github.com/constructorfleet/omo-webchat/commit/55e8882bceff74833a30b7b39481918ea2942b91))
* **ui:** v2 design tokens, pretendard, theme chrome, contract tests ([532f410](https://github.com/constructorfleet/omo-webchat/commit/532f410331b59323cb37276a26394984c6ad6319))
* **ui:** visual redesign foundation — v2 tokens, Pretendard, primitives ([6218b3c](https://github.com/constructorfleet/omo-webchat/commit/6218b3ca74cd153baf5ae0280aaa9ed44a50c7c7))
* **ui:** visual redesign T3 — shell and empty state ([c0cc085](https://github.com/constructorfleet/omo-webchat/commit/c0cc0855f6e2bb69339ce1efbe13672c67123b00))
* unify shared daemon sessions into the workspace list ([03c9bf3](https://github.com/constructorfleet/omo-webchat/commit/03c9bf33fd6a6a1c25da49848f876e795084733d))
* **web:** add admin console ([1f79d62](https://github.com/constructorfleet/omo-webchat/commit/1f79d62910c43d97d3c3f032c9b32dd7d2290226))
* **web:** add project share dialog ([3069e64](https://github.com/constructorfleet/omo-webchat/commit/3069e64e3dfd8d97197c32b4a023858124fa0ad6))
* **web:** add provider, resource, and chat ownership UI ([76cd3ed](https://github.com/constructorfleet/omo-webchat/commit/76cd3eddd78aaaebd2909d9f9d59d30b7063c074))
* **web:** add SSO sign-in and user menu ([c014a26](https://github.com/constructorfleet/omo-webchat/commit/c014a26b7622842ae5e60ff55eb7a06e2cdf6573))
* **web:** add SSO sign-in and user menu ([cb594f3](https://github.com/constructorfleet/omo-webchat/commit/cb594f3a00975726198841880aad1b1e65227fb5))
* **web:** add SSO sign-in and user menu ([b21cd75](https://github.com/constructorfleet/omo-webchat/commit/b21cd752d302a21b27019ce67e8eed11609e87a0))
* **web:** invites inbox and teams management ([fdb5b8a](https://github.com/constructorfleet/omo-webchat/commit/fdb5b8a62f34abe890b84f2cc042ee336727346c))
* **web:** role-aware projects and follower mode ([5990340](https://github.com/constructorfleet/omo-webchat/commit/599034048acf794f7c738bdea45c8e6d9608ab8b))
* **ws:** authorize chat frames by project role ([f025ff4](https://github.com/constructorfleet/omo-webchat/commit/f025ff48bafebe541acc2e6010cbc29ee089348a))
* **ws:** authorize chat frames by project role ([6d8fb64](https://github.com/constructorfleet/omo-webchat/commit/6d8fb64459d16b9f827cd8100f2bc4d2b461e7ed))
* **ws:** authorize chat frames by project role ([ce4bb3b](https://github.com/constructorfleet/omo-webchat/commit/ce4bb3b519e85f4492403136e2ca21b50476d774))
* **ws:** authorize chat frames by project role ([0f51605](https://github.com/constructorfleet/omo-webchat/commit/0f516054d9357ba10ec0df338fc4b45674c38b08))
* **ws:** filter activity and revoke access live ([e07fcbe](https://github.com/constructorfleet/omo-webchat/commit/e07fcbee0919cea7c70e0307337d28995b9ef1fc))
* **ws:** filter activity and revoke access live ([57d290a](https://github.com/constructorfleet/omo-webchat/commit/57d290a4049632ee8970564727c72f6f7b246e49))
* **ws:** filter activity and revoke access live ([90b496d](https://github.com/constructorfleet/omo-webchat/commit/90b496ddcd999e5a006e48f62fb10708f1b434c2))
* **ws:** resume history delivery instead of resending the transcript ([f9e0aaa](https://github.com/constructorfleet/omo-webchat/commit/f9e0aaafaa0247de1548b274e36422b05b241aab))


### Bug Fixes

* **accounts:** expose shared skill roots through traversal-only ACLs ([f686071](https://github.com/constructorfleet/omo-webchat/commit/f6860712a8eb70a450c04f9804686eeff3ca8ff5))
* **accounts:** restrict npm to user plugins ([f615a4e](https://github.com/constructorfleet/omo-webchat/commit/f615a4e5527c94d95b342e70517e142e9a78f272))
* **accounts:** resync project groups when user roles change ([9cf121a](https://github.com/constructorfleet/omo-webchat/commit/9cf121aad19f3252ac97903fcd5deb137e41c40e))
* **accounts:** skip rewriting equivalent engine settings ([b81df51](https://github.com/constructorfleet/omo-webchat/commit/b81df5189d0751faf254a2fa503248f9ace3150a))
* **activity:** open history directories without record sharing ([767ac98](https://github.com/constructorfleet/omo-webchat/commit/767ac9840d59eeaa860eaaf1eeeb4da3727b36cf))
* **activity:** read the compatible project task store ([b353031](https://github.com/constructorfleet/omo-webchat/commit/b3530319358a6f19971b3b88747d7dfe202455ae))
* **activity:** read the compatible project task store ([0f43938](https://github.com/constructorfleet/omo-webchat/commit/0f4393889bcf5fb8661e5c63c2df7c030917771e))
* **api:** address provider auth RPCs to an engine session ([4f0fe50](https://github.com/constructorfleet/omo-webchat/commit/4f0fe50a7991cc09478bbd10a21ffcf1b00ca7bf))
* **api:** allow read-only shared resource listings ([6d1a533](https://github.com/constructorfleet/omo-webchat/commit/6d1a533da4388c3338745cfee251b8ed3a168757))
* **api:** allow the first prompt to an unpersisted attached daemon session ([bab3e1e](https://github.com/constructorfleet/omo-webchat/commit/bab3e1e3d1479c8eb3331dd2ca0b7f28f93697f9))
* **api:** answer 400 for path names Windows rejects ([933205d](https://github.com/constructorfleet/omo-webchat/commit/933205d1cb10d1ee6906929c8f8a140d6b66e358))
* **api:** bound engine restart wait by its budget ([32ce036](https://github.com/constructorfleet/omo-webchat/commit/32ce036095946b48028da9c30c54eb873c266624))
* **api:** bound the whole engine restart wait by its budget ([71adca9](https://github.com/constructorfleet/omo-webchat/commit/71adca9d6ee3de172b7752a367e22e7ba6fad3f0))
* **api:** carry rpc session renames into enrolled chats ([8e8da64](https://github.com/constructorfleet/omo-webchat/commit/8e8da64ae0878b3d71f1864f4e15030a64cca0dd))
* **api:** discovered-catalog removal + workspace-delete tombstones ([d25df10](https://github.com/constructorfleet/omo-webchat/commit/d25df105a634df5502b52c041f71f3d2e2b7cd95))
* **api:** enforce owned successors within restart budget ([126d26e](https://github.com/constructorfleet/omo-webchat/commit/126d26e8ef3411f77277874196e0af27a21b17da))
* **api:** expose provider login cancellation ([06375e3](https://github.com/constructorfleet/omo-webchat/commit/06375e33b7b6a88fd4e8a9f8b1202f9520349501))
* **api:** hold the update lock until a timed-out restart finishes ([dcba75d](https://github.com/constructorfleet/omo-webchat/commit/dcba75d34d40f7877b5cfdcf438fe52ff88fd02c))
* **api:** initialize engine snapshots on first engine change ([dd29ea2](https://github.com/constructorfleet/omo-webchat/commit/dd29ea2dc53ef296cbe3ab505e2dc583b4e2656b))
* **api:** keep recovery available after a refused unowned restart ([f5a325f](https://github.com/constructorfleet/omo-webchat/commit/f5a325fafa0e0cd9069e4fb1053200318b780d58))
* **api:** let admins transfer ownership and fail closed without a principal ([9a4d01b](https://github.com/constructorfleet/omo-webchat/commit/9a4d01be3f8a49704615cf7288068afab9eda928))
* **api:** let engine restart retire an engine this server did not start ([fd20917](https://github.com/constructorfleet/omo-webchat/commit/fd209174b5088e2b1a630401a3f05f5899810e27))
* **api:** let engine restart retire an engine this server did not start ([9e471a1](https://github.com/constructorfleet/omo-webchat/commit/9e471a191b5b2cfa4504e60d88d6ce68e75d9be8))
* **api:** read engine files from the chat owner's agent dir ([7e416ac](https://github.com/constructorfleet/omo-webchat/commit/7e416aca10f34f8bcb22fa0a13184bd69ccee10f))
* **api:** recompose users after global resource changes ([e8d2fd9](https://github.com/constructorfleet/omo-webchat/commit/e8d2fd91e8cb0e4a07cbf5af304360f80da8341e))
* **api:** reject older-history pages from a replaced session file ([06c6109](https://github.com/constructorfleet/omo-webchat/commit/06c6109c08bcd56c6e37376f39b37e0c24cdc94e))
* **api:** report live state and comparison path for unified sessions ([fe3bc6d](https://github.com/constructorfleet/omo-webchat/commit/fe3bc6d899060dc1334bc44e82bee98ac556abda))
* **auth:** migrate callers to principal-bound sessions ([608f6f4](https://github.com/constructorfleet/omo-webchat/commit/608f6f45d575bf75d029a279bacf392aee48c52c))
* **auth:** migrate callers to principal-bound sessions ([e1861d1](https://github.com/constructorfleet/omo-webchat/commit/e1861d1d35920606b612ca440fada3f02130e238))
* **chat:** answer questions from the composer the way omo does ([bcb0faf](https://github.com/constructorfleet/omo-webchat/commit/bcb0faf193cb6bdb57b4bc2958c9c17a17365d21))
* **chat:** carry reader scroll ownership across the whole gesture ([99136ac](https://github.com/constructorfleet/omo-webchat/commit/99136ac58fcb9b16f8b136b2cc7e2462fc6e52c2))
* **chat:** consume pending scroll echoes on the next matching notification ([a4a21a0](https://github.com/constructorfleet/omo-webchat/commit/a4a21a0f0e38a454a545d786b42c496a1224790c))
* **chat:** derive the engine queue count the live queue_update omits ([e903f10](https://github.com/constructorfleet/omo-webchat/commit/e903f106f4bfdb008eecc58b0dd9c6aa0d123ebf))
* **chat:** fit the ask above the on-screen keyboard ([d043bbf](https://github.com/constructorfleet/omo-webchat/commit/d043bbfc9749b69f4c4e492fb76ee834e863c756))
* **chat:** generate transcript row keys without crypto.randomUUID on plain-HTTP origins ([3b015ec](https://github.com/constructorfleet/omo-webchat/commit/3b015ec3aaa2955c87d3030b94049932accab91c))
* **chat:** generate transcript row keys without crypto.randomUUID on plain-HTTP origins ([3a0db9e](https://github.com/constructorfleet/omo-webchat/commit/3a0db9e09c4328e8cddab804258b327a9cda5f93))
* **chat:** ground scroll ownership in contact state and motion streaks ([b82d71b](https://github.com/constructorfleet/omo-webchat/commit/b82d71b19c26a3e99f85517761228d5d29610397))
* **chat:** harden resumed history merges and keep the legacy wire ([bb23ed1](https://github.com/constructorfleet/omo-webchat/commit/bb23ed144d86f150bb2f46241cde5bcd08a3e2a0))
* **chat:** hold the newest-message pin until the reader moves the view ([cebaa52](https://github.com/constructorfleet/omo-webchat/commit/cebaa5284c14510ab77014422ae350d79a866089))
* **chat:** hold the newest-message pin until the reader moves the view ([420fa8e](https://github.com/constructorfleet/omo-webchat/commit/420fa8ec7cd2e2f33396dbed2d1fb8acc9a7e407))
* **chat:** include image content type at wsbridge boundary ([2b95bd2](https://github.com/constructorfleet/omo-webchat/commit/2b95bd202cae4cf21fc605c52056abeb3029f801))
* **chat:** include image content type at wsbridge boundary ([70b13d0](https://github.com/constructorfleet/omo-webchat/commit/70b13d0f0ef2165aa97a4a8bcb8b96973224bef5))
* **chat:** keep a forced answer on its question when the display cycles ([bd0c827](https://github.com/constructorfleet/omo-webchat/commit/bd0c827e7e9d06148e562a6fc094bcc95a3af40e))
* **chat:** keep a saved mark while older history is still loading ([ea20429](https://github.com/constructorfleet/omo-webchat/commit/ea20429a2d055964406ef92218b5849de65e5ab1))
* **chat:** keep a sent steer visible until the engine consumes it ([3344b36](https://github.com/constructorfleet/omo-webchat/commit/3344b36395d256078a644bb22f1a7bc97f5f3397))
* **chat:** keep answering an ask above the on-screen keyboard ([ef92bc3](https://github.com/constructorfleet/omo-webchat/commit/ef92bc308ae3b29f057847fe410ed03eff382a3f))
* **chat:** keep current answer targets across question updates ([2af9eda](https://github.com/constructorfleet/omo-webchat/commit/2af9eda79f52b68f6b071ecd0f79e4f3a34dbeb4))
* **chat:** keep each question's draft and lock options while sending ([793f9d2](https://github.com/constructorfleet/omo-webchat/commit/793f9d240804b3700805c0a3ca66d7959e70792d))
* **chat:** keep earlier history newest-first when a page splits ([b77cd73](https://github.com/constructorfleet/omo-webchat/commit/b77cd7373ddf513c4a38df8df7264410d44dd0d4))
* **chat:** keep every pending question and track answer delivery ([53cfddc](https://github.com/constructorfleet/omo-webchat/commit/53cfddc51369a1a4d84621f1fa20ad7a76f0e983))
* **chat:** keep following the bottom through late echoes of our own scroll ([b0584c0](https://github.com/constructorfleet/omo-webchat/commit/b0584c04a2c0f181759514b41f1982c100e9e240))
* **chat:** keep following the bottom through late echoes of our own scroll ([d8a027d](https://github.com/constructorfleet/omo-webchat/commit/d8a027d0d9fe58155dff74b1f4979350885f6557))
* **chat:** keep momentum ownership for scroll streaks and make reader simulations realistic ([21918ed](https://github.com/constructorfleet/omo-webchat/commit/21918edaeb367bed8580c79e10611f5100330439))
* **chat:** keep parked reading from snapping back to follow ([b798689](https://github.com/constructorfleet/omo-webchat/commit/b79868904167d5af87cc77ab813e13903bfee31b))
* **chat:** keep parked warm anchoring through fold, clamp, and stale measurements ([27573e5](https://github.com/constructorfleet/omo-webchat/commit/27573e5f762d94259ac0f9e84d108027fa6b2150))
* **chat:** keep question controls distinct and inside the band on phones ([44ec7e7](https://github.com/constructorfleet/omo-webchat/commit/44ec7e7a4f999b77b792f31babed94601927c00f))
* **chat:** keep row identity and anchors stable across prepends and late re-measure ([d1b91be](https://github.com/constructorfleet/omo-webchat/commit/d1b91bee9c444f77fbe242d01ccedfb0f96b70ed))
* **chat:** keep the anchor exact and the reconnected retry live ([dbdb616](https://github.com/constructorfleet/omo-webchat/commit/dbdb616ee14e535c90a188a9e425444d13dce26e))
* **chat:** keep the answer field visible when the keyboard leaves little room ([216adc7](https://github.com/constructorfleet/omo-webchat/commit/216adc7aaeed7a80245593adbcafd3641d6cf9e9))
* **chat:** keep the chat pinned to the bottom when the browser delivers deferred scroll adjustments ([b4de7f3](https://github.com/constructorfleet/omo-webchat/commit/b4de7f352e4cbf2164141acc029269d57b0630a2))
* **chat:** keep the chat pinned to the bottom when the browser delivers deferred scroll adjustments ([3e99e78](https://github.com/constructorfleet/omo-webchat/commit/3e99e7893a453e3a93a0ce39c95bd34563775e40))
* **chat:** keep the closure notice for questions that ended while disconnected ([dfc1491](https://github.com/constructorfleet/omo-webchat/commit/dfc1491e3445ea408728f237ff3601d680a2e3d4))
* **chat:** keep the composer bound to the question it answers ([dab22a9](https://github.com/constructorfleet/omo-webchat/commit/dab22a932dd7300864bd4417bbe9570201e3b61b))
* **chat:** keep the failed-history retry live after a reconnect ([223be0e](https://github.com/constructorfleet/omo-webchat/commit/223be0ea3ce965fab8262f6ac9483ca9f2855d5e))
* **chat:** keep the keyboard open while picking options ([e0da208](https://github.com/constructorfleet/omo-webchat/commit/e0da208ba0769883cdfdeb49f4bb2c2bd3f4572c))
* **chat:** keep the open conversation when reconnect history resumes ([8a79481](https://github.com/constructorfleet/omo-webchat/commit/8a79481eef7d23abe178f397661c8b00f7420e7e))
* **chat:** keep the question window in the visible region and on the right focus ([efaec52](https://github.com/constructorfleet/omo-webchat/commit/efaec524423565f365dbe86f781cc61ea04f2595))
* **chat:** keep the steer summary until the engine consumes the steer ([5619ad9](https://github.com/constructorfleet/omo-webchat/commit/5619ad90cbc0cd65ca212eee30179e4a28be4fae))
* **chat:** keep typed answers and close the window's bottom edge ([227bb87](https://github.com/constructorfleet/omo-webchat/commit/227bb8742292f90d47f55a0c5a603cb5e370c028))
* **chat:** key scroll ownership by contact and reader-seeded motion ([52b340f](https://github.com/constructorfleet/omo-webchat/commit/52b340f9522e9711cd0d660166b6aff46f84d437))
* **chat:** let reader input override scroll-echo recognition ([8241169](https://github.com/constructorfleet/omo-webchat/commit/82411697ce79694e0473c3b61abff5b372cf0c46))
* **chat:** limit the newest-message hold to while history is still loading ([77ff769](https://github.com/constructorfleet/omo-webchat/commit/77ff76943dd6b0b881b20b98b8ac3a849f1ea5a4))
* **chat:** load history on demand and keep overflow recovery non-destructive ([51cbb3e](https://github.com/constructorfleet/omo-webchat/commit/51cbb3e367df9d44122b08304f33080ad402b5b1))
* **chat:** make a multi-question ask answerable one step at a time ([0d1185f](https://github.com/constructorfleet/omo-webchat/commit/0d1185fe09f8ecc014f97fd4fabfb7f446c6111f))
* **chat:** make a multi-question ask answerable one step at a time ([971af60](https://github.com/constructorfleet/omo-webchat/commit/971af60f5f5cc7d8df84d15cd651e1dd0cd7de89))
* **chat:** make the question tool follow omo's own flow ([2409b78](https://github.com/constructorfleet/omo-webchat/commit/2409b78a4233cdadf7b40d1acec3007ae931ce86))
* **chat:** mark the steer you actually sent while older history loads ([1187793](https://github.com/constructorfleet/omo-webchat/commit/11877938d18ab57c820a256d719f8f46a2dd0e6b))
* **chat:** merge late entry ids and fence older pages to the current branch ([fa75fea](https://github.com/constructorfleet/omo-webchat/commit/fa75feab35fbc964b2562919e01e208265cda4fa))
* **chat:** mirror an engine queue reported without a pending count ([2545bde](https://github.com/constructorfleet/omo-webchat/commit/2545bde9f308a3d7852c770034b4fd874c7399a6))
* **chat:** move focus to the composer only when an ask actually ends ([08340c9](https://github.com/constructorfleet/omo-webchat/commit/08340c94bc8246705587b1dd51a7c625f649b842))
* **chat:** never lose a submitted answer silently ([2f2d10d](https://github.com/constructorfleet/omo-webchat/commit/2f2d10deb492eedc67d912995ea50d74c11afa0a))
* **chat:** never submit an answer you have not sent ([1a7b780](https://github.com/constructorfleet/omo-webchat/commit/1a7b780ecf315e7127e207e10bf86b08acd196c4))
* **chat:** paint the transcript only after its rows are measured ([36bb1a2](https://github.com/constructorfleet/omo-webchat/commit/36bb1a22975ff5372fe1d694f9c2c3a192797589))
* **chat:** pin the newest message before paint when held history mounts ([9049bad](https://github.com/constructorfleet/omo-webchat/commit/9049bad39f237b83f0a0c3950bf4bf2140b42bae))
* **chat:** pin the newest message before paint when held history mounts ([899b82b](https://github.com/constructorfleet/omo-webchat/commit/899b82bd4300173e4a8de93578d0a0d966485a28))
* **chat:** pin the tail window before the first paint of admitted history ([624c8da](https://github.com/constructorfleet/omo-webchat/commit/624c8da14b172586b9f986a298f1bf334e1618ff))
* **chat:** preserve disclosure anchoring on input ([d1a9176](https://github.com/constructorfleet/omo-webchat/commit/d1a91766d23dcf133e3d76c04e069e0cfb8f652b))
* **chat:** re-measure the answer chip row when it expands ([42bec09](https://github.com/constructorfleet/omo-webchat/commit/42bec096aa9bba12795a31c1f6b2a43cc10c92d9))
* **chat:** reach older history from short tails and bound notices by real timestamps ([9bcb385](https://github.com/constructorfleet/omo-webchat/commit/9bcb3858485040b93a3ec45b30b5e8488102ec37))
* **chat:** reject a choice that cannot be told apart ([5aa6463](https://github.com/constructorfleet/omo-webchat/commit/5aa64635ae7287f702318b04600b08222e4659ca))
* **chat:** release the newest-message hold when history stops arriving ([5a4ce7a](https://github.com/constructorfleet/omo-webchat/commit/5a4ce7ac999f8d30fe752cf69a4ff673369eb38e))
* **chat:** remap vanished warm anchors and correct the parked rewind write ([4098f4b](https://github.com/constructorfleet/omo-webchat/commit/4098f4b8631739bf302921abb7ae925a5954d023))
* **chat:** replace the transcript when resumed history identity contradicts ([d0c9c3d](https://github.com/constructorfleet/omo-webchat/commit/d0c9c3d1f31fc080e343c0c2402301aa49ad7235))
* **chat:** restore the prepend anchor when it falls outside the virtual window ([48a9aeb](https://github.com/constructorfleet/omo-webchat/commit/48a9aeb2248abd2fb685972d8f4bd6754d18fbdf))
* **chat:** resume conversation history after a dropped connection ([2c9d7a9](https://github.com/constructorfleet/omo-webchat/commit/2c9d7a9909b7378d18b85618b78b9042a45259cf))
* **chat:** retire an expired question instead of restoring it ([084150b](https://github.com/constructorfleet/omo-webchat/commit/084150bd1054c33f8bff07a871390bbcab919f0c))
* **chat:** retire parked follow without dropping iOS measurement compensation ([7078555](https://github.com/constructorfleet/omo-webchat/commit/70785556fd0a0624c18bc796df1e03c6c5f9e6ee))
* **chat:** retire the steer confirmation its own echo belongs to ([fc2e26c](https://github.com/constructorfleet/omo-webchat/commit/fc2e26c53595feb947d1e39cd169df3775ebc39c))
* **chat:** retire the steer summary on observed rejection and provider loss ([73bb15e](https://github.com/constructorfleet/omo-webchat/commit/73bb15e209f56c45359ab4a752f9180ffcd0846e))
* **chat:** reveal an admitted older page only after its anchor has converged ([eea7f85](https://github.com/constructorfleet/omo-webchat/commit/eea7f855914c1741e4893a025c2a68b5194721eb))
* **chat:** send the typed answer when a question option was picked first ([81055b2](https://github.com/constructorfleet/omo-webchat/commit/81055b2e2d7b9b6f220e0d248597ad9c67723742))
* **chat:** send the typed question answer and round the window corners ([ba2d783](https://github.com/constructorfleet/omo-webchat/commit/ba2d7838ef5c7782696c27aaf4f1aaab7e8efe47))
* **chat:** show the parked original in full inside the queue panel ([26cdb7f](https://github.com/constructorfleet/omo-webchat/commit/26cdb7f06aa935effa21272e59c08b718560a8da))
* **chat:** start older loads only on reader intent without shifting the anchor ([9965a69](https://github.com/constructorfleet/omo-webchat/commit/9965a693ef8c234e5959a2e79a978265f7cbc247))
* **chat:** stop mounting earlier history while the reader is pinned to the newest message ([039ab8d](https://github.com/constructorfleet/omo-webchat/commit/039ab8d700f4bdd52af0b8d3894cb68a8a4fc618))
* **chat:** stop mounting earlier history while the reader is pinned to the newest message ([ba9a27b](https://github.com/constructorfleet/omo-webchat/commit/ba9a27b2095f3ee5d273fe65de2c229e0a14dec7))
* **chat:** stop status updates from asking for approval ([81d9de2](https://github.com/constructorfleet/omo-webchat/commit/81d9de2cdbc0ff2a097305397051ba728545d391))
* **chat:** stop status updates from asking for approval ([6a9a81a](https://github.com/constructorfleet/omo-webchat/commit/6a9a81accffa2733c52327d3e8ad3fce78677215))
* **chat:** stop the prepend update loop and decide retry from live state ([26f1933](https://github.com/constructorfleet/omo-webchat/commit/26f193322787077e27e21be197edd1054574754b))
* **chat:** tell you when a question disappears with your answer ([884bce0](https://github.com/constructorfleet/omo-webchat/commit/884bce071bb717b4dc446804c289246f019bbfcb))
* **chat:** tell you when an update discards a pick ([b19a947](https://github.com/constructorfleet/omo-webchat/commit/b19a947e99849e82f56d8e201a7b78db1bc3ea13))
* **chat:** treat a stale approval answer as a real outcome ([f109d21](https://github.com/constructorfleet/omo-webchat/commit/f109d2117ebdab234b988107e9bf5a3d5b4bcd8d))
* **coldhistory:** key the index cache safely and stabilize history tests under load ([acc6bb5](https://github.com/constructorfleet/omo-webchat/commit/acc6bb5b947228314da988ebb1ae9c542bb774e7))
* **composer:** drop the textarea's duplicate focus ring ([ed3e28f](https://github.com/constructorfleet/omo-webchat/commit/ed3e28f18e7063d8ceb3f3b14bb96f0b709dc461))
* **composer:** drop the textarea's duplicate focus ring ([9a5fa9a](https://github.com/constructorfleet/omo-webchat/commit/9a5fa9a4aad23e4a910dd823b8f9d45503e9f32d))
* **contract:** format approval test fields ([371d55e](https://github.com/constructorfleet/omo-webchat/commit/371d55e92f7458a47663965bb7feeac70ecfc378))
* **cursorstore:** look up stored chats by durable session id ([cd61a8d](https://github.com/constructorfleet/omo-webchat/commit/cd61a8d95dc2abea0fe1f002cc3ea331fc6304a9))
* discover sessions from live events and keep established titles in sync with rpc renames ([fdacb8e](https://github.com/constructorfleet/omo-webchat/commit/fdacb8ef76779eaf5cee23252f75e542484d8f9b))
* **identity:** keep validating account homes as server-local paths ([62edf7c](https://github.com/constructorfleet/omo-webchat/commit/62edf7c667213f5e9fc12f72baa70b124916d8e1))
* **live:** filter home and sidebar to openable live rows ([51e4d90](https://github.com/constructorfleet/omo-webchat/commit/51e4d9023b25cd381da8c444ac18bd8299600d5a))
* **live:** never render a live card without an open target ([0d0994c](https://github.com/constructorfleet/omo-webchat/commit/0d0994c8b6a004a9bbee2c4354646c7911d8a4d0))
* **live:** skip live cards with no open target ([85d6795](https://github.com/constructorfleet/omo-webchat/commit/85d6795e2dc927ed91f7cb3807e5fb64ff36e1cc))
* **multi-user:** validate Linux-side paths with POSIX rules on every OS ([c0af00f](https://github.com/constructorfleet/omo-webchat/commit/c0af00fb42d875c06188647aacac73668c3d6d33))
* **omorpc:** carry OmO launch context through senpi's bundled supervisor on Windows ([b0296b5](https://github.com/constructorfleet/omo-webchat/commit/b0296b5d3a5d66b02fdb324c22a6bed3b41be0c7))
* **omorpc:** read the omo-ai 5.1 launcher's OMO_BIN for the Windows launch context ([30b1ede](https://github.com/constructorfleet/omo-webchat/commit/30b1edee145561c77c691321193662a1ebf7c52f))
* **omorpc:** restore the OmO brand in hosts running from senpi's runtime snapshot ([a0f21da](https://github.com/constructorfleet/omo-webchat/commit/a0f21da8eed1feccafd1fd4c29c1a870303e7dc4))
* **omorpc:** retire unowned engines by process group ([8d75e9b](https://github.com/constructorfleet/omo-webchat/commit/8d75e9be3bbe1a4b3dc954d3ca86184c21981ab5))
* **omorpc:** trust OMO_BIN only for the OmO brand and omo-ai's own entry ([5718a94](https://github.com/constructorfleet/omo-webchat/commit/5718a9416ec8284355ab68cadc1dd54b58058363))
* **release:** bind validation receipts to exact artifacts ([34717b3](https://github.com/constructorfleet/omo-webchat/commit/34717b3bdb0179e49bb9cb97ee6800119435dac6))
* **release:** bind validation receipts to exact artifacts ([e3f4bd6](https://github.com/constructorfleet/omo-webchat/commit/e3f4bd6492d926b692cb990c9889c3bb7facfbab))
* **release:** outlast multi-minute registry lag in publication confirmation ([84a99ae](https://github.com/constructorfleet/omo-webchat/commit/84a99ae0c32346c3a8265ecd2459aec3d43fa4a3))
* **release:** outlast multi-minute registry lag in publication confirmation ([6cd334c](https://github.com/constructorfleet/omo-webchat/commit/6cd334cd9f9952c34d1c4b23be356299393e698c))
* resolve bun runtime independently of global package layout ([0cff1bc](https://github.com/constructorfleet/omo-webchat/commit/0cff1bc915b91bb0425e4f7c8e625b957f5293d9))
* restore running-sessions section and home block, show unattached daemon session work ([6f63345](https://github.com/constructorfleet/omo-webchat/commit/6f6334572e527f42767382562510d069b4ca894e))
* **rpcwatch:** keep a session closed when it vanishes mid-poll ([f14d71c](https://github.com/constructorfleet/omo-webchat/commit/f14d71c8d0bc035c7531aeccc6055d7271993c31))
* **session,api:** expose binding and content revisions for live identity ([8fbaac1](https://github.com/constructorfleet/omo-webchat/commit/8fbaac190df0994b0834f60ae1cc4514fddb37ff))
* **session,api:** project live-row identity from the current owner ([a8f85d6](https://github.com/constructorfleet/omo-webchat/commit/a8f85d6ffb18b7a0d4e1dbd8053a69dbd9fe581a))
* **session,wsbridge:** consume transfer backlog, reject over-limit attach, isolate shutdown ([c156d49](https://github.com/constructorfleet/omo-webchat/commit/c156d495b3a59150ef48f744157970aee9736c67))
* **session,wsbridge:** lossless recovery handoff without blocking acquisition ([9e02b3d](https://github.com/constructorfleet/omo-webchat/commit/9e02b3d5c2d5577e31370cc1327a16d902592456))
* **session,wsbridge:** rewire overflow into bounded same-socket recovery ([8ee69c6](https://github.com/constructorfleet/omo-webchat/commit/8ee69c625bc179f074576bde0413a9b79be2f972))
* **session,wsbridge:** stop killing sockets on subscriber overflow ([9332565](https://github.com/constructorfleet/omo-webchat/commit/933256545f6551949d4974716dfc255f6d9afb3a))
* **session:** anchor the agent activity store at its projects directory ([10a9ae2](https://github.com/constructorfleet/omo-webchat/commit/10a9ae299f132bfd8fc885a62145577dfbcc582a))
* **session:** attach enrolled rpc routes on a dedicated connection ([9bc07de](https://github.com/constructorfleet/omo-webchat/commit/9bc07de9444ef4cbfbf5dc65f8d14bef9c8b0884))
* **session:** attach enrolled rpc sessions through a dedicated connection ([1c6dc5d](https://github.com/constructorfleet/omo-webchat/commit/1c6dc5dfd7df22ff440c3a161b51500e0bab4ac9))
* **session:** attribute retained occurrences from the first replay gate ([1443417](https://github.com/constructorfleet/omo-webchat/commit/14434173034d4fc4e851d07a0a81fb621cb31e61))
* **session:** bound the open-time tail and preview by bytes ([9a70390](https://github.com/constructorfleet/omo-webchat/commit/9a703903eeae0841bfa2dce19ed4e1bf4cbab0b7))
* **session:** bound, ownership-derived live-row identity with monotonic revisions ([b907f2b](https://github.com/constructorfleet/omo-webchat/commit/b907f2bac7c1247562a22b9eb5c8f78710de9e96))
* **session:** confirm question delivery and forward draft progress to omo ([e9d4c6e](https://github.com/constructorfleet/omo-webchat/commit/e9d4c6efb99ff20d207a8880b63d95870f0da704))
* **session:** evict unused overview history before resident identities ([4c72df1](https://github.com/constructorfleet/omo-webchat/commit/4c72df198495aa05b2daa54c999d4d26201dbb11))
* **session:** fence live-row identity across rebind and deletion ([7c6cf5b](https://github.com/constructorfleet/omo-webchat/commit/7c6cf5b242673a12e3bc7a8beab5850d0682e5a1))
* **session:** gate entry appended delivery by subscriber capability ([3b9ffbb](https://github.com/constructorfleet/omo-webchat/commit/3b9ffbb25f33e617a1337b39fcdb4d91e77067c0))
* **session:** ignore watcher names observed before the latest rename ([63930dc](https://github.com/constructorfleet/omo-webchat/commit/63930dc23da07be6d60de93b1717027bbe83692e))
* **session:** keep established titles and apply rpc renames to open chats ([bbee794](https://github.com/constructorfleet/omo-webchat/commit/bbee79421b9273333ec000ceb4684f79673a080b))
* **session:** keep preview bursts out of recovery transfers ([702d3ee](https://github.com/constructorfleet/omo-webchat/commit/702d3ee732e2c39617f24950476a6fb222f52e75))
* **session:** key unbound live rows by their stored chat ([5ab6a7f](https://github.com/constructorfleet/omo-webchat/commit/5ab6a7fb1b5d18cde61de9e484e997cfcdd2e3ac))
* **session:** key unbound live rows by their stored chat ([4160ae7](https://github.com/constructorfleet/omo-webchat/commit/4160ae7d557ebc60bd476b4abe7209d5515b12ab))
* **session:** memoize history parses so prepends keep row identity ([482735d](https://github.com/constructorfleet/omo-webchat/commit/482735d065bf83a497df67adfc93f864b66537dc))
* **session:** never hand back a session whose transport already died ([92b34cc](https://github.com/constructorfleet/omo-webchat/commit/92b34cca5100df9ce128775ecaacfffc4d627bc2))
* **session:** occurrence-safe replay dedup and delivery-path id recording ([7166fe1](https://github.com/constructorfleet/omo-webchat/commit/7166fe1a307277538f7f6a3843993b06041c634e))
* **session:** preserve the replay-drain tail in overflow transfer ([dd24e53](https://github.com/constructorfleet/omo-webchat/commit/dd24e5328d4607f32320af971ae9cc45f8ecb5bd))
* **session:** preview durable history before engine acquisition ([9830e66](https://github.com/constructorfleet/omo-webchat/commit/9830e6670656c8d5214504ebfb88c6ed53d347ac))
* **session:** project renamed titles onto cached live rows ([b16fdb4](https://github.com/constructorfleet/omo-webchat/commit/b16fdb417813886f0477077efb6c023307ebef8e))
* **session:** release dedicated attach on provider route loss ([adba808](https://github.com/constructorfleet/omo-webchat/commit/adba8089674b1b70775b20167ef367f50b2ef59e))
* **session:** retire superseded live-row identities ([b3e27fe](https://github.com/constructorfleet/omo-webchat/commit/b3e27fe78effe885b65ec2a9ae52ab2a5dee971f))
* **session:** shed transient preview frames under subscriber backpressure ([1090ea1](https://github.com/constructorfleet/omo-webchat/commit/1090ea10484d06216b3dfa0a9769ed0b5ba47564))
* **session:** shed transient preview frames under subscriber backpressure ([d9d42a7](https://github.com/constructorfleet/omo-webchat/commit/d9d42a708b7c0b80d38ea308594b3f349939037b))
* **session:** suppress duplicate replayed entries during reattach ([199f955](https://github.com/constructorfleet/omo-webchat/commit/199f9554f9b923c11b52b9eb46611597a910d26d))
* **session:** suppress duplicate replayed entries during reattach ([a0d78d9](https://github.com/constructorfleet/omo-webchat/commit/a0d78d99ddd90d90f95166cdd13f1c8411344c7f))
* **session:** type history parse cache keys as raw entries ([f1cd85c](https://github.com/constructorfleet/omo-webchat/commit/f1cd85cf95fa41179744bd67708beaee1d3d1c24))
* **sidebar:** let the folder glyph carry disclosure and tighten session indent ([4c5ac2f](https://github.com/constructorfleet/omo-webchat/commit/4c5ac2f54cdd41ef48f54d26134a51e2be503492))
* **sidebar:** let the folder glyph carry disclosure and tighten session indent ([e6c06af](https://github.com/constructorfleet/omo-webchat/commit/e6c06af24896606fb1c4fb61f13b49e15dcf6704))
* stop killing sockets on subscriber overflow (reconnect loop) ([15894a8](https://github.com/constructorfleet/omo-webchat/commit/15894a88d50cb5e8fe4c5ed1c590dca03e73ee4e))
* **supervisor:** keep adopted session copies readable by the server ([4b86054](https://github.com/constructorfleet/omo-webchat/commit/4b860549cb59921c8aa62c9ef4beeb195f04eca6))
* **supervisor:** wait for engine sockets inside connect-engine ([b64182e](https://github.com/constructorfleet/omo-webchat/commit/b64182e9499aaefa9ca6ba740726b0a14dea6329))
* **ui:** 44px coarse-pointer hit areas for shell targets (visual redesign T3b) ([8dd1267](https://github.com/constructorfleet/omo-webchat/commit/8dd1267156531058951a4f9e608f0781574debba))
* **ui:** accessible workspace actions and full coarse header targets ([b1e7539](https://github.com/constructorfleet/omo-webchat/commit/b1e7539dabdf65ec3f391cb9c9a3ca191a5122cd))
* **ui:** align chat timeline rails and motion tokens ([bda0037](https://github.com/constructorfleet/omo-webchat/commit/bda0037772bd97f6d667662756043b6ad246d9e3))
* **ui:** align DAG progress and token geometry ([0c14028](https://github.com/constructorfleet/omo-webchat/commit/0c140285ccba6095ad9d43e1566a1f6cc36b18aa))
* **ui:** align workspace label columns ([cd9275f](https://github.com/constructorfleet/omo-webchat/commit/cd9275fb14cf3a35c2470fdaeee4cf08e3e49e0c))
* **ui:** balance compact phone DAG node padding ([6617a7d](https://github.com/constructorfleet/omo-webchat/commit/6617a7de1d394332a5893228d8ad426f5bb94379))
* **ui:** centre live-card ink in the card box ([e1955d2](https://github.com/constructorfleet/omo-webchat/commit/e1955d2ad006e3dc400ffaa5897e757ca3229d22))
* **ui:** centre overview rows inside taller touch targets ([2a7545f](https://github.com/constructorfleet/omo-webchat/commit/2a7545ffce4d9513654e0bb4c4c5c8a7e4d9b593))
* **ui:** contain render failures to the failing pane instead of blanking the app ([372a0bb](https://github.com/constructorfleet/omo-webchat/commit/372a0bb142a67cea5bffb1858fda75c8586dc3c0))
* **ui:** contain render failures to the failing pane instead of blanking the app ([f1a2139](https://github.com/constructorfleet/omo-webchat/commit/f1a2139f60c2e2e85efc3275fcb878676aef698b))
* **ui:** correct compact activity graph status ([2b6cbb5](https://github.com/constructorfleet/omo-webchat/commit/2b6cbb5906902a377a3f756594fdca6f747f6f27))
* **ui:** dissolve dense DAG rows at clip boundary ([64a7d05](https://github.com/constructorfleet/omo-webchat/commit/64a7d053fe546ec24173d42df202ca837289b0f2))
* **ui:** emphasis alignment follow-up E37-E41 ([eab8a39](https://github.com/constructorfleet/omo-webchat/commit/eab8a396ab891985af0fe56c6856f1e24b3876b5))
* **ui:** enclose the workspace folder in the row highlight ([d2181ac](https://github.com/constructorfleet/omo-webchat/commit/d2181ace00e96573669e9573bce4fb5f52ea82ba))
* **ui:** enclose the workspace folder in the row highlight ([85a7c87](https://github.com/constructorfleet/omo-webchat/commit/85a7c876a9199f729518ec06b11c5279bb373b9b))
* **ui:** expose tool glyph for timeline rail ([7cefc86](https://github.com/constructorfleet/omo-webchat/commit/7cefc86181fc80c22bd4a3e20ca13099e4121bb5))
* **ui:** fade the transcript under the narrow scroll-to-bottom button ([0490c14](https://github.com/constructorfleet/omo-webchat/commit/0490c1411c9c3ab02a8fa5fec6b687a442d3ff71))
* **ui:** fade the transcript under the narrow scroll-to-bottom button ([03fb6ba](https://github.com/constructorfleet/omo-webchat/commit/03fb6ba1b9018027f5f95f75f583af1ac48378da))
* **ui:** fold the running spinner into the count pill ([8cbda84](https://github.com/constructorfleet/omo-webchat/commit/8cbda84d62c2d3404ca637474bec0a02dd6978c5))
* **ui:** give sidebar workspace rows equal edge insets ([6843369](https://github.com/constructorfleet/omo-webchat/commit/68433697575cb93e7d82f732a7e48810b6ac704e))
* **ui:** give sidebar workspace rows equal edge insets ([e45fc0d](https://github.com/constructorfleet/omo-webchat/commit/e45fc0d6b029efe8fe72f569c11dfe84fb2f21fe))
* **ui:** give the sessions heading a running pill ([d559f12](https://github.com/constructorfleet/omo-webchat/commit/d559f121241b5a24f90cb6998ba415e35bd264fa))
* **ui:** grow shell hit areas for coarse pointers ([75dd798](https://github.com/constructorfleet/omo-webchat/commit/75dd798f4735c55809440a7e47bc749e67cb8656))
* **ui:** join unsplit workspace names into one word ([7351b65](https://github.com/constructorfleet/omo-webchat/commit/7351b65839875a055ce4829d1b4028e6339792ec))
* **ui:** keep activity graph text legible and contained ([82b2cfd](https://github.com/constructorfleet/omo-webchat/commit/82b2cfd07964451d28d7af9b216b8e3fc9fd3fda))
* **ui:** keep discovery single-flight and retry a failed first load ([9141130](https://github.com/constructorfleet/omo-webchat/commit/914113056471de92cc703320d0331b057e6a917e))
* **ui:** keep drawer workspace glyphs and numbers visible ([a8d20c8](https://github.com/constructorfleet/omo-webchat/commit/a8d20c81072311aaa9884e94afd4e4f1ab3b54ce))
* **ui:** keep the touch workspace count visible and space the folder icon ([1bd5877](https://github.com/constructorfleet/omo-webchat/commit/1bd587745a40c97a7137161da0d3af3081436504))
* **ui:** keep the touch workspace count visible and space the folder icon ([eef1f9a](https://github.com/constructorfleet/omo-webchat/commit/eef1f9adfe1c6db4a4b19ae6ca30ade3aa939bb2))
* **ui:** keep the workspace tail space from collapsing ([508a2e5](https://github.com/constructorfleet/omo-webchat/commit/508a2e5880fe59fe9716f1ac8e1e7cd9f06220f5))
* **ui:** preserve chat pane overlay visibility ([357205e](https://github.com/constructorfleet/omo-webchat/commit/357205e3def98121a6dc18801fc72d4d1abfb77d))
* **ui:** preserve sidebar toggle focus ([050e975](https://github.com/constructorfleet/omo-webchat/commit/050e975c576d1e614107d928845a2e7b66bd2484))
* **ui:** refresh bound rows across pages and match identity by comparison path ([a071f68](https://github.com/constructorfleet/omo-webchat/commit/a071f68d514e4a9c21a729bcda1424d15dcb867b))
* **ui:** refresh expanded workspaces regardless of live ownership ([0fbe857](https://github.com/constructorfleet/omo-webchat/commit/0fbe857b56686a544219aff6753f185361693c1e))
* **ui:** remove desktop sidebar width animation ([9cf6e2e](https://github.com/constructorfleet/omo-webchat/commit/9cf6e2ec0f35dfcb458c0e230388a44b0002644b))
* **ui:** remove discovered rows/picker path + stale-response generation guard ([d40579c](https://github.com/constructorfleet/omo-webchat/commit/d40579c29dd8879caf7cc041a37b796c46b295c7))
* **ui:** repair thinking and pane transitions ([3144c5c](https://github.com/constructorfleet/omo-webchat/commit/3144c5c123ef3852fa30acce4fe7604e7ac06801))
* **ui:** restore activity shelf and DAG status emphasis ([ebe2270](https://github.com/constructorfleet/omo-webchat/commit/ebe22705b877b3e7d0ac3901a7160f2022e0d0a5))
* **ui:** restore emphasis on chat and form controls ([b0e9194](https://github.com/constructorfleet/omo-webchat/commit/b0e91941e280acc42ff531f41a4e03a8c69ede49))
* **ui:** restore empty pane and toast emphasis ([2d23c8f](https://github.com/constructorfleet/omo-webchat/commit/2d23c8f243c2806c881737564e5a8cb2cbf1c7f1))
* **ui:** restore semantic emphasis contract ([7c8d128](https://github.com/constructorfleet/omo-webchat/commit/7c8d1287d15d14f68fbe3a85a54b18490f6846fc))
* **ui:** restore separated transcript activity cards ([68c5596](https://github.com/constructorfleet/omo-webchat/commit/68c5596c8b7dbf801edeeae2e0b09681ffc86882))
* **ui:** restore sidebar status and action emphasis ([2a549d9](https://github.com/constructorfleet/omo-webchat/commit/2a549d960a85d723ced65094f5760ebe232650b9))
* **ui:** restore status emphasis and tool separation ([2611e2a](https://github.com/constructorfleet/omo-webchat/commit/2611e2a0f6172e8f8b777dfae3d4e6d0ae78f57f))
* **ui:** restore the running-sessions section and home block ([f457396](https://github.com/constructorfleet/omo-webchat/commit/f4573964bed386f086e0ba859769e4d4f18471b0))
* **ui:** restore workspace action focus ([7702edf](https://github.com/constructorfleet/omo-webchat/commit/7702edf9f41608185d0c8873e8d826628b4b53a0))
* **ui:** round the question window's action row to the panel corners ([92c7bf0](https://github.com/constructorfleet/omo-webchat/commit/92c7bf05beeb6575f624f637641456ab7e74645b))
* **ui:** run the catalog load and discovery through one request gate ([ed91fcc](https://github.com/constructorfleet/omo-webchat/commit/ed91fccd37082e4c6f5a29b56515b3f4e514cacd))
* **ui:** scale desktop graph text with the font setting ([b10a662](https://github.com/constructorfleet/omo-webchat/commit/b10a662159c9c6c463499294f4c6fd45c14b2021))
* **ui:** select the failed pane when focus enters its fallback ([c31863f](https://github.com/constructorfleet/omo-webchat/commit/c31863fde2f14a649c3b5ff0c02bc2a495b56090))
* **ui:** stop DAG graph freeze on unlabeled long-prompt nodes ([b532fcd](https://github.com/constructorfleet/omo-webchat/commit/b532fcdd9007b763f78960f860f8efe2798bdb3f))
* **ui:** stop DAG graph freeze on unlabeled long-prompt nodes ([c4f8d3d](https://github.com/constructorfleet/omo-webchat/commit/c4f8d3da2ea0ab1a8f3fd4111b67987748e60f44))
* **update:** follow omo-ai's release channel instead of pinning [@beta](https://github.com/beta) ([552b2e5](https://github.com/constructorfleet/omo-webchat/commit/552b2e5752c8af946c6c7eff11505bed24b2639c))
* **update:** follow omo-ai's release channel instead of pinning [@beta](https://github.com/beta) ([c5d1741](https://github.com/constructorfleet/omo-webchat/commit/c5d1741243e0bc25aaad6881d5e65c83f930bb40))
* **web:** stack collapsed sidebar rail controls ([3fd3542](https://github.com/constructorfleet/omo-webchat/commit/3fd354203c484ff6683f6b93e3e36aeb4bd934e4))
* **workspace:** fence live identity and badge authority by server provenance ([d25373f](https://github.com/constructorfleet/omo-webchat/commit/d25373f8c8925ca17aad97045395f355680a1b07))
* **workspace:** fence live identity and badge authority by server provenance ([1796938](https://github.com/constructorfleet/omo-webchat/commit/1796938cc62588e38e10e3f88401272e92bfa93a))
* **wsbridge:** coalesce overflow recovery signals and resume from delivered history ([4ea88ea](https://github.com/constructorfleet/omo-webchat/commit/4ea88ea15e065f039555d0e44d58ec5de517f492))
* **wsbridge:** fence overlap e2e injection on the reattach ready frame ([e857079](https://github.com/constructorfleet/omo-webchat/commit/e85707925cb8860da84c805274e204f6f20f1631))
* **wsbridge:** fence overlap e2e injection on the reattach ready frame ([404df87](https://github.com/constructorfleet/omo-webchat/commit/404df87e75bfe3eb2de8c0c75fb046eb554a1650))
* **wsbridge:** map entry.appended explicitly for contract v4 ([97a64e9](https://github.com/constructorfleet/omo-webchat/commit/97a64e9f83209b58d86c8c0ec24fec693b15b018))
* **wsbridge:** restore sendSessionError error-code precedence ([100320e](https://github.com/constructorfleet/omo-webchat/commit/100320e6f2469edf838675a3d64602768989d268))
* **ws:** rearm heartbeat deadline on inbound frames ([23cab3a](https://github.com/constructorfleet/omo-webchat/commit/23cab3a5b5e12d551683df83e3319e0cb219dc5d))
