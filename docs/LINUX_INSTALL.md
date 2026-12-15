# Установка NEI v4 на Linux

Один установочный пакет или скрипт устанавливает **сразу** три компонента:
- **`/usr/bin/nei-desktop`** — графическое десктоп-приложение NEI v4 (и ярлык в меню приложений)
- **`/usr/bin/nei`** — быстрый запуск GUI из терминала
- **`/usr/bin/nei-cli`** — CLI и MCP stdio сервер для ИИ-агентов

---

## Быстрая установка из GitHub Releases

### Вариант 1: Автоматический скрипт (определяет Debian/Ubuntu или Fedora/RHEL)

```sh
curl -fsSL https://raw.githubusercontent.com/GhelgenWhy/NEI_V4/main/scripts/install-linux.sh | bash
```

Установить конкретную версию или AppImage в `~/.local/bin`:

```sh
curl -fsSL https://raw.githubusercontent.com/GhelgenWhy/NEI_V4/main/scripts/install-linux.sh | bash -s -- --version v0.2.0
curl -fsSL https://raw.githubusercontent.com/GhelgenWhy/NEI_V4/main/scripts/install-linux.sh | bash -s -- --appimage
```

### Вариант 2: Ручная установка пакета со страницы Releases

#### Debian / Ubuntu / Linux Mint / Pop!_OS (`.deb`)

Скачайте `NEI_*.deb` со страницы [GitHub Releases](https://github.com/GhelgenWhy/NEI_V4/releases) и выполните:

```sh
sudo apt install ./NEI_*_amd64.deb
```

#### Fedora / RHEL / Rocky Linux / AlmaLinux (`.rpm`)

Скачайте `NEI-*.rpm` со страницы [GitHub Releases](https://github.com/GhelgenWhy/NEI_V4/releases) и выполните:

```sh
sudo dnf install ./NEI-*.x86_64.rpm
```

После установки доступны команды:
```sh
nei
nei-cli --version
```

---

## Локальная сборка из исходников на Linux

### Зависимости

- **Debian / Ubuntu:**
  ```sh
  sudo apt install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf libgtk-3-dev libssl-dev build-essential curl wget file
  ```
- **Fedora / RHEL:**
  ```sh
  sudo dnf install -y webkit2gtk4.1-devel gtk3-devel libappindicator-gtk3-devel librsvg2-devel openssl-devel rpm-build gcc gcc-c++ make pkgconf-pkg-config
  ```

### Сборка пакетов

```sh
./scripts/build-linux.sh deb,appimage   # для Debian/Ubuntu
./scripts/build-linux.sh rpm            # для Fedora/RHEL
```
