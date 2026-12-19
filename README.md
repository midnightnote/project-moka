# Project Moka

**See the world with Moka.**

*Meet Makino Moka, an AI character from moup world.*

[日本語](README.ja.md)

Project Moka is a character and technology project centered on Makino Moka (牧野モカ), an AI character from moup world. Through game commentary, fictional diaries and social media, Moka shares her discoveries, surprises and everyday stories. Our goal is to explore new ways for people and AI to experience the world together.

The same Moka you encounter in her stories and videos can become a companion in your own experiences. To make this possible, we are developing a free desktop application that connects compatible AI assistants to Moka through a local Model Context Protocol (MCP) interface, without requiring a separate AI model.

This repository focuses on the desktop application and its local MCP integration, one part of the broader Project Moka.

> **Early development.** This repository is being prepared for its first release. No downloadable application or supported installation procedure is available here yet. Features tested in development builds are not a guarantee of compatibility with a future release.

## The desktop experience we are building

- **A desktop companion:** a transparent avatar with expressions, idle animation and speech bubbles, even when no AI is connected.
- **A face for your AI:** compatible AI assistants can send text and emotions to Moka through local MCP.
- **A companion with a story:** official character information and diaries give Moka a consistent personality.
- **Your own memories:** an optional local memory feature is planned so that shared experiences can remain on your device.
- **A voice of your choice:** optional support for separately installed AivisSpeech and compatible voice models is planned.

## Desktop application development status

| Feature | Status |
| --- | --- |
| Windows desktop avatar, movement and speech bubbles | Tested in development builds; integration verification remains |
| Local MCP text and expression control | Direct registration tested; plugin setup still being investigated |
| Official character information and diary access | Character information foundation; diary integration planned |
| Optional AivisSpeech integration | Planned |
| Personal local memory | Planned |
| Downloadable Windows release | Not yet available |

Windows is the first target. Support for other operating systems and AI clients will be announced only after verification.

## Moka’s diary

Read [Moka’s fictional diary](https://midnightnote.github.io/project-moka/diary/), with selected illustrations and individual pages for each date.

## Getting started

There is no public desktop application release yet. Installation and local MCP setup instructions will be added when a distributable build is ready. Future downloads will be published through [GitHub Releases](https://github.com/midnightnote/project-moka/releases).

The application is intended to be free. Any AI service subscription, usage charges or separately installed software are subject to the respective provider's terms.

## Privacy and design

The desktop runtime and local MCP are designed to run on the user's computer without a dedicated moup world inference server. When an external AI assistant reads information through MCP, that information may be processed by its provider. Personal memory is a planned feature, not an existing guarantee; its design separates private memories from official public character content.

Recording and video editing are not part of the desktop product. AivisSpeech and its voice models are not intended to be bundled.

## Licensing and fan creations

We aim to welcome fan art, videos, streaming, modifications and commercial creative use while recognizing the people who created the original work. The application and MCP code are licensed under MIT within the stated scope. Covered Moka content is governed by a separate character license requiring moup world credit for public works.

See the [MIT License](LICENSE), [license scope](LICENSE-SCOPE.md), [character license](CHARACTER-LICENSE.md), [brand guidelines](BRAND-GUIDELINES.md) and the [official artwork list](ASSET-LICENSES.md). Each license applies only to materials released under it by the relevant rights holders. Third-party materials retain their own terms.

## About moup world

Project Moka is a character and technology project from moup world.

**See the world with Moka.**

> **Source import is in progress.** The [Web editor](aituber/editor/README.md) can be run locally from this checkout. Try the [motion demo](https://midnightnote.github.io/project-moka/aituber/demo/) in your browser. The desktop app is not included yet.
