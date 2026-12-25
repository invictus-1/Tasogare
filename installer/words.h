// Written by scripts/words.mjs --tidy from lang/setup.*.json. Do not edit.
#pragma once

/** Windows' own language, without where it is spoken. */
inline int spoken() { return GetUserDefaultUILanguage() & 0x3ff; }

inline const wchar_t* saidNormalStart() {
  switch (spoken()) {
    case 0x07: return L"Close this window and open Tasogare normally, without Run as administrator. This also applies to setup and removal.";
    case 0x0a: return L"Close this window and open Tasogare normally, without Run as administrator. This also applies to setup and removal.";
    case 0x19: return L"Close this window and open Tasogare normally, without Run as administrator. This also applies to setup and removal.";
    case 0x04: return L"Close this window and open Tasogare normally, without Run as administrator. This also applies to setup and removal.";
    case 0x11: return L"Close this window and open Tasogare normally, without Run as administrator. This also applies to setup and removal.";
    case 0x12: return L"Close this window and open Tasogare normally, without Run as administrator. This also applies to setup and removal.";
    default: return L"Close this window and open Tasogare normally, without Run as administrator. This also applies to setup and removal.";
  }
}

inline const wchar_t* saidIncomplete() {
  switch (spoken()) {
    case 0x07: return L"This installer is incomplete. Download it again from the releases page.";
    case 0x0a: return L"This installer is incomplete. Download it again from the releases page.";
    case 0x19: return L"This installer is incomplete. Download it again from the releases page.";
    case 0x04: return L"This installer is incomplete. Download it again from the releases page.";
    case 0x11: return L"This installer is incomplete. Download it again from the releases page.";
    case 0x12: return L"This installer is incomplete. Download it again from the releases page.";
    default: return L"This installer is incomplete. Download it again from the releases page.";
  }
}

inline const wchar_t* saidSetup() {
  switch (spoken()) {
    case 0x07: return L"Tasogare Setup";
    case 0x0a: return L"Tasogare Setup";
    case 0x19: return L"Tasogare Setup";
    case 0x04: return L"Tasogare Setup";
    case 0x11: return L"Tasogare Setup";
    case 0x12: return L"Tasogare Setup";
    default: return L"Tasogare Setup";
  }
}

inline const wchar_t* saidUninstall() {
  switch (spoken()) {
    case 0x07: return L"Uninstall Tasogare";
    case 0x0a: return L"Uninstall Tasogare";
    case 0x19: return L"Uninstall Tasogare";
    case 0x04: return L"Uninstall Tasogare";
    case 0x11: return L"Uninstall Tasogare";
    case 0x12: return L"Uninstall Tasogare";
    default: return L"Uninstall Tasogare";
  }
}
