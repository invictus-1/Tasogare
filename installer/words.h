// Written by scripts/words.mjs --tidy from lang/setup.*.json. Do not edit.
#pragma once

/** Windows' own language, without where it is spoken. */
inline int spoken() { return GetUserDefaultUILanguage() & 0x3ff; }

inline const wchar_t* saidNormalStart() {
  switch (spoken()) {
    case 0x07: return L"Schließ dieses Fenster und öffne Tasogare normal, ohne „Als Administrator ausführen“. Das gilt auch für das Installieren und Entfernen.";
    case 0x0a: return L"Cierra esta ventana y abre Tasogare de forma normal, sin Ejecutar como administrador. Lo mismo vale para instalarlo y desinstalarlo.";
    case 0x19: return L"Закройте это окно и откройте Tasogare обычным способом, без «Запуск от имени администратора». Это относится и к установке, и к удалению.";
    case 0x04: return L"请关闭此窗口，然后正常打开 Tasogare，不要“以管理员身份运行”。安装和卸载时也一样。";
    case 0x11: return L"このウィンドウを閉じ、「管理者として実行」を使わずに普通にTasogareを開いてください。インストールと削除のときも同じです。";
    case 0x12: return L"이 창을 닫고 ‘관리자 권한으로 실행’ 없이 Tasogare를 평소처럼 여세요. 설치하거나 제거할 때도 마찬가지예요.";
    default: return L"Close this window and open Tasogare normally, without Run as administrator. This also applies to setup and removal.";
  }
}

inline const wchar_t* saidIncomplete() {
  switch (spoken()) {
    case 0x07: return L"Dieses Installationsprogramm ist unvollständig. Lade es von der Release-Seite noch einmal herunter.";
    case 0x0a: return L"Este instalador está incompleto. Descárgalo de nuevo desde la página de versiones.";
    case 0x19: return L"Этот установщик неполный. Скачайте его ещё раз со страницы выпусков.";
    case 0x04: return L"此安装程序不完整。请从发布页面重新下载。";
    case 0x11: return L"このインストーラーは不完全です。リリースページからもう一度ダウンロードしてください。";
    case 0x12: return L"이 설치 프로그램은 온전하지 않아요. 릴리스 페이지에서 다시 다운로드하세요.";
    default: return L"This installer is incomplete. Download it again from the releases page.";
  }
}

inline const wchar_t* saidSetup() {
  switch (spoken()) {
    case 0x07: return L"Tasogare-Setup";
    case 0x0a: return L"Instalación de Tasogare";
    case 0x19: return L"Установка Tasogare";
    case 0x04: return L"Tasogare 安装程序";
    case 0x11: return L"Tasogareセットアップ";
    case 0x12: return L"Tasogare 설치";
    default: return L"Tasogare Setup";
  }
}

inline const wchar_t* saidUninstall() {
  switch (spoken()) {
    case 0x07: return L"Tasogare deinstallieren";
    case 0x0a: return L"Desinstalar Tasogare";
    case 0x19: return L"Удалить Tasogare";
    case 0x04: return L"卸载 Tasogare";
    case 0x11: return L"Tasogareをアンインストール";
    case 0x12: return L"Tasogare 제거";
    default: return L"Uninstall Tasogare";
  }
}
