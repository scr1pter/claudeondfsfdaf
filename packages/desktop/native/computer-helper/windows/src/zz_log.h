#pragma once
// Temporary, measuring only. Joined nowhere.
#include <windows.h>
#include <string>
inline double zz_now() { LARGE_INTEGER c{}, f{}; QueryPerformanceCounter(&c); QueryPerformanceFrequency(&f); return static_cast<double>(c.QuadPart) * 1000.0 / static_cast<double>(f.QuadPart); }
inline void zz_log(const char* what, double value = 0) noexcept {
  try {
    const auto line = std::to_string(zz_now()) + " " + std::to_string(GetCurrentProcessId()) + ":" + std::to_string(GetCurrentThreadId()) + " " + what + " " + std::to_string(value) + "\n";
    const auto file = CreateFileW(L"C:\\zz\\driver.txt", FILE_APPEND_DATA, FILE_SHARE_READ | FILE_SHARE_WRITE, nullptr, OPEN_ALWAYS, 0, nullptr);
    if (file == INVALID_HANDLE_VALUE) return;
    DWORD written = 0; (void)WriteFile(file, line.data(), static_cast<DWORD>(line.size()), &written, nullptr); CloseHandle(file);
  } catch (...) {}
}
