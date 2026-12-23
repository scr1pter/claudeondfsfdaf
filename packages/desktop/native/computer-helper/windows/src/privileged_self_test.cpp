#include "privileged_self_test.h"
#include "privileged_target.h"
#include "accessibility.h"
#include "availability.h"
#include "input.h"
#include "input_guardian.h"
#include "lifecycle.h"
#include "parent_identity.h"
#include "user_input.h"
#include "windows_process_tree.h"
#include <objidl.h>
#include <wincodec.h>
#include <tlhelp32.h>
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <map>
#include <mutex>
#include <set>
#include <thread>
#include <utility>

namespace vector::computer {
namespace {
struct ScenarioFailure { std::wstring reason, stage, native_code; };
struct ScenarioSkip { std::wstring reason; };
void require(bool value) { if (!value) throw ScenarioFailure{L"assertion_failed"}; }
template<class Body> decltype(auto) diagnostic_stage(std::wstring_view stage, Body body) {
  try { return body(); }
  catch (const ScenarioSkip&) { throw; }
  catch (const ScenarioFailure& failure) {
    if (!failure.stage.empty()) throw;
    throw ScenarioFailure{failure.reason, std::wstring(stage), L"unknown"};
  }
  catch (const Failure& failure) {
    throw ScenarioFailure{windows_privileged_reason(failure.code) ? failure.code : L"native_operation_failed",
      std::wstring(stage), windows_privileged_native_code(failure.code)};
  }
  catch (...) { throw ScenarioFailure{L"native_operation_failed", std::wstring(stage), L"unknown"}; }
}
JsonObject object(std::wstring_view text) { return JsonObject::Parse(winrt::hstring(text)); }
std::optional<uint64_t> number(const JsonObject& value, const wchar_t* name) { return value.HasKey(name) ? safe_integer(value.Lookup(name)) : std::nullopt; }
bool isolated() {
  wchar_t value[3]{}; return GetEnvironmentVariableW(L"VECTOR_COMPUTER_TEST_ISOLATED", value, 3) == 1 && value[0] == L'1' && value[1] == L'\0';
}
DWORD immediate_parent() {
  winrt::handle snapshot(CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0));
  if (!snapshot || snapshot.get() == INVALID_HANDLE_VALUE) throw ScenarioFailure{L"target_validation_failed"};
  PROCESSENTRY32W entry{}; entry.dwSize = static_cast<DWORD>(sizeof(entry));
  if (!Process32FirstW(snapshot.get(), &entry)) throw ScenarioFailure{L"target_validation_failed"};
  size_t count = 0;
  do {
    if (++count > 65'536) throw ScenarioFailure{L"target_validation_failed"};
    if (entry.th32ProcessID == GetCurrentProcessId()) {
      if (!entry.th32ParentProcessID || entry.th32ParentProcessID == GetCurrentProcessId()) throw ScenarioFailure{L"target_validation_failed"};
      return entry.th32ParentProcessID;
    }
  } while (Process32NextW(snapshot.get(), &entry));
  throw ScenarioFailure{L"target_validation_failed"};
}
struct PrivilegedRunCleanup {
  std::atomic_bool revoked{false};
  std::mutex mutex;
  std::vector<std::function<void()>> actions;
  void add(std::function<void()> action) {
    bool immediately = false;
    { std::lock_guard lock(mutex); immediately = revoked.load(); if (!immediately) actions.push_back(action); }
    if (immediately) action();
  }
  void revoke() noexcept {
    if (revoked.exchange(true)) return;
    std::vector<std::function<void()>> pending;
    { std::lock_guard lock(mutex); pending.swap(actions); }
    bool apartment = false;
    try { winrt::init_apartment(winrt::apartment_type::multi_threaded); apartment = true; } catch (...) {}
    // Input/service cleanup was registered after the owned target. Retire actual input before
    // requesting that target's exit; no watcher metadata lock spans either cleanup path.
    for (auto action = pending.rbegin(); action != pending.rend(); ++action) try { (*action)(); } catch (...) {}
    if (apartment) winrt::uninit_apartment();
  }
};
enum class CaptureFailureStage { none, inventory_initial, inventory_refresh, native_read, commit_current };
enum class CaptureReadRoute { none, screen, window };
enum class CaptureColorStage { location, masked, unmasked, mask_unknown };
std::wstring_view capture_color_stage(CaptureColorStage stage, CaptureReadRoute route) noexcept {
  static constexpr std::array<std::array<std::wstring_view, 3>, 4> stages{{
    {L"capture-color-location-screen", L"capture-color-location-window", L"capture-color-location-unknown"},
    {L"capture-color-masked-screen", L"capture-color-masked-window", L"capture-color-masked-unknown"},
    {L"capture-color-unmasked-screen", L"capture-color-unmasked-window", L"capture-color-unmasked-unknown"},
    {L"capture-color-mask-unknown-screen", L"capture-color-mask-unknown-window", L"capture-color-mask-unknown-unknown"}}};
  const auto index = route == CaptureReadRoute::screen ? 0U : route == CaptureReadRoute::window ? 1U : 2U;
  return stages[static_cast<size_t>(stage)][index];
}
std::wstring_view capture_read_stage(CaptureReadPhase phase) noexcept {
  static constexpr std::array<std::wstring_view, static_cast<size_t>(CaptureReadPhase::count)> stages{
    L"", L"capture-read-surface-before", L"capture-read-context-before", L"capture-screen-bounds",
    L"capture-screen-dc", L"capture-screen-memory-dc", L"capture-screen-dib", L"capture-screen-select",
    L"capture-screen-blit", L"capture-screen-flush", L"capture-screen-copy", L"capture-window-supported",
    L"capture-window-frame", L"capture-window-device", L"capture-window-interop", L"capture-window-factory-ticket",
    L"capture-window-factory", L"capture-window-factory-current", L"capture-window-factory-context",
    L"capture-window-factory-retired", L"capture-window-item-ticket",
    L"capture-window-item-create", L"capture-window-item-expired-cancelled",
    L"capture-window-item-full-cancelled-setup-lt25-rpc-lt25", L"capture-window-item-full-cancelled-setup-lt25-rpc-from25to49",
    L"capture-window-item-full-cancelled-setup-lt25-rpc-ge50", L"capture-window-item-full-cancelled-setup-ge25-rpc-lt25",
    L"capture-window-item-full-cancelled-setup-ge25-rpc-from25to49", L"capture-window-item-full-cancelled-setup-ge25-rpc-ge50",
    L"capture-window-item-expired-denied", L"capture-window-item-expired-other",
    L"capture-window-item-current-cancelled", L"capture-window-item-current-denied", L"capture-window-item-current-other", L"capture-window-item-current",
    L"capture-window-item-acquisition-expired", L"capture-window-item-full-ticket-expired",
    L"capture-window-item-full-expired-setup-lt25-rpc-lt25", L"capture-window-item-full-expired-setup-lt25-rpc-from25to49",
    L"capture-window-item-full-expired-setup-lt25-rpc-ge50", L"capture-window-item-full-expired-setup-ge25-rpc-lt25",
    L"capture-window-item-full-expired-setup-ge25-rpc-from25to49", L"capture-window-item-full-expired-setup-ge25-rpc-ge50",
    L"capture-window-item-truncated-ticket-expired",
    L"capture-window-item-context", L"capture-window-item-retired", L"capture-window-item-size",
    L"capture-window-pool", L"capture-window-session", L"capture-window-start-ticket", L"capture-window-start",
    L"capture-window-start-current", L"capture-window-first-frame", L"capture-window-content-size",
    L"capture-window-texture", L"capture-window-description", L"capture-window-staging", L"capture-window-copy",
    L"capture-window-map", L"capture-window-crop", L"capture-window-current", L"capture-read-surface-after",
    L"capture-read-context-after", L"capture-window-worker-prepare", L"capture-window-worker-start",
    L"capture-window-worker-wait", L"capture-window-worker-exit", L"capture-window-worker-reply",
    L"capture-window-worker-cleanup", L"capture-window-worker-deadline", L"capture-window-worker-auth",
    L"capture-window-worker-target", L"capture-window-worker-read"};
  const auto index = static_cast<size_t>(phase); return index < stages.size() ? stages[index] : std::wstring_view{};
}
bool fixture_color(const CaptureBitmap& image, uint32_t x, uint32_t y) noexcept {
  if (!image.valid() || x >= image.width || y >= image.height) return false;
  const auto offset = (static_cast<size_t>(y) * image.width + x) * 4;
  return image.bgra[offset + 3] == 255 && std::abs(int(image.bgra[offset + 2]) - 32) <= 8 && std::abs(int(image.bgra[offset + 1]) - 128) <= 8 && std::abs(int(image.bgra[offset]) - 192) <= 8;
}
struct AffinitySamplePlan {
  uint64_t request_id = 0;
  std::weak_ptr<WindowsTargetClient> client;
  WindowsTargetState fixture;
  WindowsWindow main, excluded;
  ServerSession session;
  CaptureDisplay display;
  uint32_t sample_x = 0, sample_y = 0;
  bool phase(const ServerSession& value) const noexcept {
    return session.id == value.id && session.run_epoch == value.run_epoch && session.observation_epoch == value.observation_epoch &&
      session.revision == value.revision && session.mode == value.mode && session.paused == value.paused;
  }
  // HF-6: the first false term, in the original short-circuit order. Closed values only: no
  // window handle, pid or title leaves this plan. current() is defined by it so they cannot drift.
  WindowsAffinityStale first_stale() const noexcept {
    try {
      const auto target = client.lock();
      if (!target) return WindowsAffinityStale::target_lost;
      if (!target->current()) return WindowsAffinityStale::target_stale;
      if (target->pid() != fixture.pid) return WindowsAffinityStale::pid;
      if (!windows_window_current(main)) return WindowsAffinityStale::main_window;
      if (!windows_window_current(excluded)) return WindowsAffinityStale::excluded_window;
      const POINT point{static_cast<LONG>(display.bounds.x + sample_x), static_cast<LONG>(display.bounds.y + sample_y)};
      if (!fixture.patch.contains(point)) return WindowsAffinityStale::point_patch;
      if (!fixture.excluded_bounds.contains(point)) return WindowsAffinityStale::point_excluded;
      if (GetWindow(excluded.hwnd, GW_OWNER) != main.hwnd) return WindowsAffinityStale::owner;
      const auto hit = windows_privileged_affinity_hit(GetAncestor(WindowFromPoint(point), GA_ROOT), main.hwnd, excluded.hwnd);
      if (hit != WindowsAffinityStale::none) return hit;
      DWORD affinity = WDA_NONE;
      const bool read = GetWindowDisplayAffinity(excluded.hwnd, &affinity) != FALSE;
      return windows_privileged_affinity_value(read, affinity);
    } catch (...) { return WindowsAffinityStale::exception; }
  }
  bool current() const noexcept { return first_stale() == WindowsAffinityStale::none; }
};
struct CaptureFailureTrace {
  std::atomic_uint32_t inventories{0};
  std::atomic<CaptureFailureStage> failure{CaptureFailureStage::none};
  std::atomic<WindowsInventoryDiagnostic> native_failure{WindowsInventoryDiagnostic::none};
  std::atomic<CaptureReadPhase> read_failure{CaptureReadPhase::none};
  std::atomic<CaptureReadRoute> read_route{CaptureReadRoute::none};
  std::shared_ptr<const AffinitySamplePlan> affinity_plan;
  std::function<bool()> affinity_current;
  std::atomic_bool affinity_attempted{false};
  std::atomic_int affinity_sample{0}; // 0 absent, 1 false, 2 true; private metadata only.
  std::atomic<WindowsAffinityStale> affinity_stale{WindowsAffinityStale::none};
  // The plan's freshness during the display read; keeps the first closed stale term it observed.
  bool affinity_plan_current() noexcept {
    const auto stale = affinity_plan->first_stale();
    auto expected = WindowsAffinityStale::none;
    if (stale != WindowsAffinityStale::none) affinity_stale.compare_exchange_strong(expected, stale);
    return stale == WindowsAffinityStale::none;
  }
  void record(CaptureFailureStage stage) noexcept {
    if (native_failure.load() != WindowsInventoryDiagnostic::none || read_failure.load() != CaptureReadPhase::none) return;
    auto expected = CaptureFailureStage::none; failure.compare_exchange_strong(expected, stage);
  }
  void record_native(WindowsInventoryDiagnostic diagnostic) noexcept {
    if (failure.load() != CaptureFailureStage::none || windows_inventory_diagnostic_stage(diagnostic).empty()) return;
    auto expected = WindowsInventoryDiagnostic::none; native_failure.compare_exchange_strong(expected, diagnostic);
  }
  void record_read(CaptureReadPhase phase) noexcept {
    if (failure.load() != CaptureFailureStage::none || native_failure.load() != WindowsInventoryDiagnostic::none || capture_read_stage(phase).empty()) return;
    auto expected = CaptureReadPhase::none; read_failure.compare_exchange_strong(expected, phase);
  }
  std::wstring recorded() const noexcept {
    try {
      const auto exact = windows_inventory_diagnostic_stage(native_failure.load());
      if (!exact.empty()) return std::wstring(exact);
      const auto read = capture_read_stage(read_failure.load()); if (!read.empty()) return std::wstring(read);
      switch (failure.load()) {
        case CaptureFailureStage::inventory_initial: return L"capture-inventory-initial";
        case CaptureFailureStage::inventory_refresh: return L"capture-inventory-refresh";
        case CaptureFailureStage::native_read: return L"capture-native-read";
        case CaptureFailureStage::commit_current: return L"capture-commit-current";
        default: return {};
      }
    } catch (...) { return {}; }
  }
};
// Native CaptureService providers are synchronous. The diagnostic scope belongs to its actual
// handler thread, so receipt checks and unrelated later operations cannot rewrite this attempt.
thread_local std::shared_ptr<CaptureFailureTrace> capture_trace;
class CaptureTraceScope final {
 public:
  explicit CaptureTraceScope(std::shared_ptr<CaptureFailureTrace> trace) : previous_(capture_trace) { capture_trace = std::move(trace); }
  ~CaptureTraceScope() { capture_trace = std::move(previous_); }
  CaptureTraceScope(const CaptureTraceScope&) = delete;
  CaptureTraceScope& operator=(const CaptureTraceScope&) = delete;
 private:
  std::shared_ptr<CaptureFailureTrace> previous_;
};
CaptureBackend diagnostic_capture_backend(CaptureBackend backend) {
  const auto inventory = backend.inventory;
  backend.inventory = [inventory](const auto& session, const auto& current) {
    const auto trace = capture_trace;
    const auto index = trace ? trace->inventories.fetch_add(1) : 0U;
    try { return inventory(session, current); }
    catch (...) { if (trace) trace->record(index == 0 ? CaptureFailureStage::inventory_initial : CaptureFailureStage::inventory_refresh); throw; }
  };
  const auto read = backend.read;
  backend.read = [read](const auto& request, const auto& current) {
    const auto trace = capture_trace;
    if (trace) trace->read_route.store(request.window && request.isolate_window ? CaptureReadRoute::window : CaptureReadRoute::screen);
    try {
      bool sample = false;
      try {
        sample = trace && trace->affinity_plan && !trace->affinity_attempted.exchange(true) &&
          !request.window && !request.isolate_window && request.bounds == trace->affinity_plan->display.bounds &&
          trace->affinity_current && trace->affinity_current() && current() && trace->affinity_plan_current();
      } catch (...) {}
      auto image = read(request, current);
      try {
        if (sample && image.valid() && image.width == request.bounds.width && image.height == request.bounds.height &&
            trace->affinity_plan->sample_x < image.width && trace->affinity_plan->sample_y < image.height &&
            trace->affinity_current() && current() && trace->affinity_plan_current()) {
          const auto matches = fixture_color(image, trace->affinity_plan->sample_x, trace->affinity_plan->sample_y);
          if (trace->affinity_current() && current()) trace->affinity_sample.store(matches ? 2 : 1);
        }
      } catch (...) { /* Sampling never changes the production read result or failure. */ }
      return image;
    }
    catch (...) { if (trace) trace->record(CaptureFailureStage::native_read); throw; }
  };
  const auto current = backend.current;
  backend.current = [current](const auto& inventory, const auto& session) {
    const auto trace = capture_trace;
    try { const auto result = current(inventory, session); if (!result && trace) trace->record(CaptureFailureStage::commit_current); return result; }
    catch (...) { if (trace) trace->record(CaptureFailureStage::commit_current); throw; }
  };
  return backend;
}
struct CaptureDiagnosticSummary {
  std::wstring failure_stage; CaptureReadRoute read_route = CaptureReadRoute::none;
  std::optional<bool> affinity_sample;
  WindowsAffinityStale affinity_stale = WindowsAffinityStale::none;
};
struct NativeReply {
  JsonObject document; std::vector<uint8_t> image; std::wstring failure_stage;
  CaptureReadRoute read_route = CaptureReadRoute::none;
  std::optional<bool> affinity_sample;
  WindowsAffinityStale affinity_stale = WindowsAffinityStale::none;
};
struct ScenarioState {
  std::weak_ptr<Dispatcher> dispatcher;
  std::shared_ptr<CaptureService> captures;
  std::shared_ptr<AccessibilityService> accessibility;
  std::shared_ptr<InputService> input;
  std::shared_ptr<UserInputService> detector;
  std::shared_ptr<WindowsPrivilegedRunAuthority> authority;
  std::atomic_bool live{true}, physical{false};
  std::mutex mutex;
  std::condition_variable changed;
  std::map<uint64_t, NativeReply> replies;
  std::map<uint64_t, CaptureDiagnosticSummary> diagnostics;
  std::shared_ptr<const AffinitySamplePlan> pending_affinity;
  bool available() const noexcept { return live.load() && authority && authority->current(); }
  bool publish(const JsonObject& document, std::span<const uint8_t> image) {
    std::lock_guard lock(mutex);
    if (document.HasKey(L"event")) { const auto name = document.GetNamedString(L"event", L""); if (name == L"user_input" || name == L"stop") physical.store(true); changed.notify_all(); return true; }
    const auto id = number(document, L"id"); if (!id || *id == 0) return false;
    if (*id >= 1'000'000) return image.empty(); // Only the private heartbeat producer owns these ids.
    if (replies.size() >= 16 || image.size() > kMaxFrameBytes || replies.contains(*id)) return false;
    CaptureDiagnosticSummary diagnostic;
    if (const auto found = diagnostics.find(*id); found != diagnostics.end()) { diagnostic = std::move(found->second); diagnostics.erase(found); }
    replies.emplace(*id, NativeReply{JsonObject::Parse(document.Stringify()), {image.begin(), image.end()}, std::move(diagnostic.failure_stage), diagnostic.read_route, diagnostic.affinity_sample, diagnostic.affinity_stale}); changed.notify_all(); return true;
  }
};
Dispatcher::Handler diagnostic_handler(Dispatcher::Handler handler, std::weak_ptr<ScenarioState> weak) {
  try {
    return [handler, weak](const auto& request, const auto& context, auto done) {
      std::shared_ptr<CaptureFailureTrace> trace;
      try { trace = std::make_shared<CaptureFailureTrace>(); } catch (...) {}
      CaptureTraceScope scope(trace);
      if (!trace) { handler(request, context, std::move(done)); return; }
      try {
        std::shared_ptr<const AffinitySamplePlan> plan;
        if (const auto active = weak.lock()) {
          std::lock_guard lock(active->mutex);
          if (active->pending_affinity && active->pending_affinity->request_id == request.id) plan = std::exchange(active->pending_affinity, {});
        }
        if (plan && request.op == L"capture" && context.session && plan->phase(*context.session) &&
            request.args.GetNamedObject(L"target").GetNamedString(L"display") == plan->display.id) {
          trace->affinity_plan = std::move(plan);
          trace->affinity_current = [weak, current = context.is_current] {
            const auto active = weak.lock(); return active && active->available() && current();
          };
        }
      } catch (...) { /* An unbound sample remains absent and cannot satisfy the private assertion. */ }
      Dispatcher::Completion observed;
      try {
        observed = [weak, trace, id = request.id, done](Dispatcher::Result result) mutable {
          try {
            const auto stage = std::holds_alternative<Failure>(result) ? trace->recorded() : std::wstring{};
            const auto route = trace->read_route.load();
            const auto sample = trace->affinity_sample.load();
            const auto affinity = sample == 0 ? std::optional<bool>{} : std::optional<bool>{sample == 2};
            const auto stale = trace->affinity_stale.load();
            if (!stage.empty() || route != CaptureReadRoute::none || stale != WindowsAffinityStale::none) if (const auto active = weak.lock()) {
              std::lock_guard lock(active->mutex); if (active->diagnostics.size() < 16) active->diagnostics.insert_or_assign(id, CaptureDiagnosticSummary{stage, route, affinity, stale});
            }
          } catch (...) {
            // Metadata is best effort; the original completion/result always remains authoritative.
          }
          done(std::move(result));
        };
      } catch (...) { handler(request, context, std::move(done)); return; }
      handler(request, context, std::move(observed));
    };
  } catch (...) { return handler; }
}
class NativeScenario final {
 public:
  NativeScenario(const WindowsTargetState& target, std::shared_ptr<WindowsPrivilegedRunAuthority> authority,
                 const std::shared_ptr<PrivilegedRunCleanup>& cleanup) : state(std::make_shared<ScenarioState>()) {
    state->authority = std::move(authority);
    if (!state->available()) throw ScenarioFailure{L"target_validation_failed"};
    const std::weak_ptr<ScenarioState> weak = state;
    const auto native_windows = WindowsBackend::system(windows_child_shell, windows_privileged_inventory_failure);
    windows = std::make_shared<WindowService>(windows_window_policy(), native_windows, windows_privileged_inventory_failure);
    auto capture_backend = CaptureBackend::system(windows_privileged_inventory_failure, windows_privileged_capture_read_failure);
    try { capture_backend = diagnostic_capture_backend(capture_backend); } catch (...) {}
    state->captures = std::make_shared<CaptureService>(std::move(capture_backend));
    const auto uia = WindowsUiaBackend::system(); auto accessibility_backend = AccessibilityBackend::system(state->captures, uia);
    accessibility_backend.mutation_current = [weak](const auto& session) { const auto active = weak.lock(); return active && active->available() && active->detector && active->detector->foreground_ready(session); };
    state->accessibility = std::make_shared<AccessibilityService>(std::move(accessibility_backend));
    guardian = InputGuardian::native(); auto native_input = InputBackend::system(state->captures, guardian); const auto rules = native_input.text_rules;
    const std::weak_ptr<AccessibilityService> weak_accessibility = state->accessibility;
    state->input = std::make_shared<InputService>(uia_input_provider(uia, [weak_accessibility](const auto& observation, const auto& expected, const auto& session) {
      const auto service = weak_accessibility.lock(); if (!service) throw Failure{L"stale_ref", L"The isolated native session ended."}; service->verify_input(observation, expected, session);
    }, {}, rules), std::move(native_input));
    UserInputCallbacks callbacks;
    callbacks.physical = [weak](const auto& event, const auto& session, bool takeover) { const auto active = weak.lock(); const auto server = active ? active->dispatcher.lock() : nullptr; return server && server->physical_input(event, session, takeover); };
    callbacks.stop = [weak](auto by, const auto& session) { const auto active = weak.lock(); const auto server = active ? active->dispatcher.lock() : nullptr; return server && server->stop_from_physical_input(by, session); };
    callbacks.detection = [weak](bool alive, auto reason, const auto& session, auto detail) { const auto active = weak.lock(); const auto server = active ? active->dispatcher.lock() : nullptr; return server && server->input_detection(alive, reason, session, detail); };
    callbacks.readiness_changed = [weak](const auto& session) { const auto active = weak.lock(); const auto server = active ? active->dispatcher.lock() : nullptr; if (server) server->foreground_readiness_changed(session); };
    state->detector = std::make_shared<UserInputService>(guardian->tag(), std::move(callbacks));
    Dispatcher::Options options;
    // The CLI self-test admits only a verified same-source private target. This in-process authority
    // never exposes a serving pipe and is not evidence of an ordinary caller's responsibility.
    options.responsible = true;
    options.send = [active = state](const auto& reply, auto bytes) { return active->publish(reply, bytes); };
    options.available = [active = state] { return active->available(); };
    options.foreground_ready = [active = state](const auto& session) { return active->available() && active->detector->foreground_ready(session); };
    options.foreground_pending = [active = state](const auto& session) { return active->available() && active->detector->readiness(session) == UserInputReadiness::pending; };
    options.native_event_current = [active = state](const JsonObject& event, const std::optional<ServerSession>& session) {
      if (event.GetNamedString(L"event", L"") == L"input_detection" && event.HasKey(L"alive") && event.Lookup(L"alive").ValueType() == JsonValueType::Boolean && event.GetNamedBoolean(L"alive")) return active->available() && session && active->detector->foreground_ready(*session);
      return true;
    };
    options.release_all = [active = state] { return active->input->release_all(); };
    options.prepare_release_all = [active = state] { return active->input->prepare_release_all(); };
    options.session_changed = [active = state](auto session) { active->accessibility->note_session(session); active->detector->session_changed(session); };
    options.observations_invalidated = [active = state] { active->accessibility->invalidate_observations(); active->captures->invalidate(); };
    options.cleanup = [active = state](auto) { active->accessibility->invalidate_observations(true); active->captures->invalidate(); };
    server = std::make_shared<Dispatcher>(std::move(options)); state->dispatcher = server;
    cleanup->add([active = state] {
      active->live.store(false); active->changed.notify_all();
      active->detector->close();
      try { active->input->release_all_async([](bool, uint32_t) {}); } catch (...) {}
      try { if (const auto dispatcher = active->dispatcher.lock()) dispatcher->close(L"isolated-parent-stopped"); } catch (...) {}
      active->input->close();
      try { active->accessibility->close(); } catch (...) {}
      try { active->captures->close(); } catch (...) {}
    });
    if (!state->available()) throw ScenarioFailure{L"target_validation_failed"};
    server->register_handler(L"apps.list", 15'000, false, false, diagnostic_handler([service = windows](const auto& request, const auto& context, auto done) { service->list(request.args, context, std::move(done)); }, weak));
    server->register_handler(L"window.focus", 5000, true, true, [service = windows](const auto& request, const auto& context, auto done) { service->focus(request.args, context, std::move(done)); });
    server->register_handler(L"displays.list", 4000, false, false, [service = state->captures](const auto& request, const auto& context, auto done) { service->displays(request.args, context, std::move(done)); });
    server->register_handler(L"capture", 10'000, true, false, diagnostic_handler([service = state->captures](const auto& request, const auto& context, auto done) { service->capture(request.args, context, std::move(done)); }, weak));
    server->register_handler(L"ui.tree", 15'000, true, false, [service = state->accessibility](const auto& request, const auto& context, auto done) { service->tree(request.args, context, std::move(done)); });
    server->register_handler(L"ui.focused", 5000, true, false, [service = state->accessibility](const auto& request, const auto& context, auto done) { service->focused(request.args, context, std::move(done)); });
    server->register_handler(L"ui.perform", 5000, true, true, [service = state->accessibility](const auto& request, const auto& context, auto done) { service->perform(request.args, context, std::move(done)); });
    server->register_handler(L"ui.setValue", 5000, true, true, [service = state->accessibility](const auto& request, const auto& context, auto done) { service->set_value(request.args, context, std::move(done)); });
    for (const auto operation : {L"input.click", L"input.type", L"input.hold"}) server->register_handler(operation, 30'000, true, true, [service = state->input](const auto& request, const auto& context, auto done) { service->handle(request.op, request.args, context, std::move(done)); });
    const auto window = native_windows.observe(target.window); require(window.owner.process.pid == target.pid && window.hwnd == target.window);
    JsonObject begin = object(LR"({"sessionId":"isolated-windows-target","phaseRevision":1,"mode":"foreground","approved":[],"vectorPids":[],"vectorWindowIds":[],"overlayWindowIds":[],"escStops":false,"stopChord":"control+alt+escape","heartbeatMs":2000})");
    JsonArray approved; approved.Append(window.owner.identity.wire()); begin.Insert(L"approved", approved);
    if (!state->available()) throw ScenarioFailure{L"target_validation_failed"};
    detector_started = state->detector->start(); success(request(L"session.begin", begin));
    heartbeat = std::jthread([weak](std::stop_token stop) {
      bool initialized = false;
      try {
        winrt::init_apartment(winrt::apartment_type::multi_threaded); initialized = true;
        const auto started = GetTickCount64(); auto next_heartbeat = started; uint64_t id = 1'000'000;
        while (!stop.stop_requested()) {
          const auto active = weak.lock(); if (!active || !active->available()) break;
          const auto dispatcher = active->dispatcher.lock(); if (!dispatcher) break;
          const auto now = GetTickCount64();
          if (now - started >= 100'000) { active->live.store(false); dispatcher->close(L"isolated-deadline"); active->changed.notify_all(); break; }
          if (now >= next_heartbeat) { dispatcher->receive(Request{++id, L"heartbeat", JsonObject{}, 32}); next_heartbeat = now + 1500; }
          std::this_thread::sleep_for(std::chrono::milliseconds(25));
        }
      } catch (...) { if (const auto active = weak.lock()) { active->live.store(false); active->changed.notify_all(); } }
      if (initialized) winrt::uninit_apartment();
    });
  }
  ~NativeScenario() { close(); }
  uint64_t begin(std::wstring_view operation, const JsonObject& args) {
    if (!state->available() || next >= 999'999) throw ScenarioFailure{L"deadline_exceeded"};
    const auto id = ++next; server->receive(Request{id, std::wstring(operation), JsonObject::Parse(args.Stringify()), encoded_size(args) + 128}); return id;
  }
  NativeReply wait(uint64_t id, uint32_t timeout_ms = 16'000) {
    std::unique_lock lock(state->mutex);
    if (!state->changed.wait_for(lock, std::chrono::milliseconds(timeout_ms), [&] { return state->replies.contains(id) || !state->available(); })) throw ScenarioFailure{L"deadline_exceeded"};
    const auto found = state->replies.find(id); if (found == state->replies.end()) throw ScenarioFailure{L"deadline_exceeded"};
    auto result = std::move(found->second); state->replies.erase(found); return result;
  }
  NativeReply request(std::wstring_view operation, const JsonObject& args = {}) { return wait(begin(operation, args)); }
  NativeReply capture_affinity_display(const CaptureReceipt& frame, const WindowsTargetState& shown, const std::shared_ptr<WindowsTargetClient>& target) {
    const auto plan = diagnostic_stage(L"affinity-sample-plan", [&] {
      const auto phase = session();
      diagnostic_stage(L"affinity-plan-context", [&] { require(state->available()); });
      diagnostic_stage(L"affinity-plan-target", [&] { require(target && target->current()); });
      diagnostic_stage(L"affinity-plan-fixture", [&] { require(frame.window && valid_windows_target_state(shown) && shown.affinity && shown.excluded_visible && shown.patch.contains(shown.excluded_bounds)); });
      diagnostic_stage(L"affinity-plan-main", [&] { require(target->pid() == shown.pid && frame.window->hwnd == shown.window && frame.window->surface == shown.window && frame.window->bounds == shown.bounds &&
        frame.window->owner.process.pid == shown.pid && frame.window->physical_owner.process.pid == shown.pid && frame.window->window_class == windows_target_class); });
      diagnostic_stage(L"affinity-plan-session", [&] { require(frame.session_id == phase.id && frame.run_epoch == phase.run_epoch && frame.observation_epoch == phase.observation_epoch && frame.revision == phase.revision); });
      diagnostic_stage(L"affinity-plan-current-frame", [&] { require(state->captures->current(frame, phase)); });
      const auto display = std::find_if(frame.inventory.displays.begin(), frame.inventory.displays.end(), [&](const auto& value) { return value.id == frame.display_id; });
      const auto excluded = std::find_if(frame.inventory.windows.begin(), frame.inventory.windows.end(), [&](const auto& value) { return value.hwnd == shown.excluded; });
      diagnostic_stage(L"affinity-plan-display", [&] { require(display != frame.inventory.displays.end() && display->bounds.contains(shown.excluded_bounds)); });
      diagnostic_stage(L"affinity-plan-excluded-surface", [&] { require(excluded != frame.inventory.windows.end() && excluded->window); });
      diagnostic_stage(L"affinity-plan-excluded-owner", [&] { require(excluded->window->surface == shown.excluded && excluded->window->bounds == shown.excluded_bounds && excluded->window->owner.process.pid == shown.pid &&
        excluded->window->physical_owner.process.pid == shown.pid && excluded->window->window_class == L"VectorComputerIsolatedTargetExcluded"); });
      const auto fit = fit_capture(display->bounds, {1024, 1024, 1'048'576});
      const auto x = std::floor((double(shown.excluded_bounds.x - display->bounds.x) + double(shown.excluded_bounds.width) / 2) * fit.scale);
      const auto y = std::floor((double(shown.excluded_bounds.y - display->bounds.y) + double(shown.excluded_bounds.height) / 2) * fit.scale);
      const auto source_x = std::floor((x + 0.5) / fit.scale), source_y = std::floor((y + 0.5) / fit.scale);
      diagnostic_stage(L"affinity-plan-geometry", [&] { require(x >= 0 && y >= 0 && x < fit.width && y < fit.height && source_x >= 0 && source_y >= 0 && source_x < display->bounds.width && source_y < display->bounds.height); });
      diagnostic_stage(L"affinity-plan-request", [&] { require(next < 999'999); });
      auto value = std::make_shared<AffinitySamplePlan>(); value->request_id = next + 1; value->client = target; value->fixture = shown;
      value->main = *frame.window; value->excluded = *excluded->window; value->session = phase; value->display = *display;
      value->sample_x = static_cast<uint32_t>(source_x); value->sample_y = static_cast<uint32_t>(source_y);
      const auto stale = value->first_stale();
      if (stale != WindowsAffinityStale::none) diagnostic_stage(windows_privileged_affinity_stale_stage(stale, false), [&] { require(false); });
      diagnostic_stage(L"affinity-plan-current-context", [&] { require(state->available()); }); return value;
    });
    JsonObject args = object(LR"({"budget":{"maxWidth":1024,"maxHeight":1024,"maxPixels":1048576},"format":"png"})");
    JsonObject selection; selection.Insert(L"display", JsonValue::CreateStringValue(plan->display.id)); args.Insert(L"target", selection);
    struct Clear {
      std::shared_ptr<ScenarioState> state; uint64_t id;
      ~Clear() {
        std::shared_ptr<const AffinitySamplePlan> retired;
        { std::lock_guard lock(state->mutex); if (state->pending_affinity && state->pending_affinity->request_id == id) retired = std::exchange(state->pending_affinity, {}); }
      }
    } clear{state, plan->request_id};
    { std::lock_guard lock(state->mutex); require(!state->pending_affinity); state->pending_affinity = plan; }
    return request(L"capture", args);
  }
  static void success(const NativeReply& reply, std::wstring_view stage = {}) {
    if (!reply.document.GetNamedBoolean(L"ok", false)) {
      const auto origin = windows_privileged_origin_stage(reply.document.GetNamedString(L"error", L""), stage, reply.failure_stage);
      throw ScenarioFailure{L"native_operation_failed", origin,
        origin.empty() ? std::wstring{} : windows_privileged_native_code(reply.document.GetNamedString(L"code", L""))};
    }
  }
  static bool failure(const NativeReply& reply, std::wstring_view code) { return windows_privileged_response_failure(reply.document, code); }
  ServerSession session() const { const auto current = server->session_snapshot(); if (!current) throw ScenarioFailure{L"native_operation_failed"}; return *current; }
  JsonObject phase(JsonObject args) const { const auto current = session(); args.Insert(L"sessionId", JsonValue::CreateStringValue(current.id)); args.Insert(L"phaseRevision", JsonValue::CreateNumberValue(static_cast<double>(current.revision.value_or(0)))); return args; }
  bool await_input() {
    const auto deadline = GetTickCount64() + 1500;
    while (detector_started && state->available() && GetTickCount64() < deadline) {
      if (state->physical.load()) throw ScenarioSkip{L"physical_takeover"};
      const auto current = session(); if (!current.paused && state->detector->foreground_ready(current)) return true;
      std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }
    return false;
  }
  void require_input(HWND target) {
    if (!state->available()) throw ScenarioFailure{L"deadline_exceeded"};
    if (state->physical.load()) throw ScenarioSkip{L"physical_takeover"};
    const auto current = session(); if (current.paused || !state->detector->foreground_ready(current)) throw ScenarioSkip{L"input_detection_unavailable"};
    if (GetForegroundWindow() != target) throw ScenarioSkip{L"foreground_unavailable"};
  }
  // Since W9 this self-test stays uncalibrated until row 16, so the scope its session begins with
  // can only ever publish "unavailable", at a moment set by whichever environment trigger first
  // fails it. Dispatcher::input_detection cancels the active request at that first loss, while a
  // repeated loss in the paused phase cancels nothing. Force its only possible verdict now through the
  // public reset seam and wait, boundedly, for its pause, so no session-bound row races it. This
  // sends no request and retries nothing; a missing verdict fails closed with a closed stage. Any
  // pause settles it, a physical takeover included, so it never skips; await_input still does.
  void settle_input_detection() {
    if (!detector_started) return;
    const auto begun = server->session_snapshot();
    if (!state->available() || !begun) throw ScenarioFailure{L"deadline_exceeded", L"input-settle-context", L"unknown"};
    if (begun->paused) return;
    state->detector->setup_reset();
    const auto deadline = GetTickCount64() + 1000;
    while (state->available() && GetTickCount64() < deadline) {
      const auto current = server->session_snapshot(); if (!current) break;
      if (current->paused) return;
      std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }
    const auto stage = windows_privileged_settle_stage(state->available(), *begun, server->session_snapshot());
    if (!stage.empty()) throw ScenarioFailure{L"deadline_exceeded", stage, L"unknown"};
  }
  bool close() noexcept {
    if (closed) return cleanup_ok;
    bool released = false;
    try { if (!server->closed() && state->live.load()) { const auto id = begin(L"input.releaseAll", JsonObject{}); released = wait(id, 1000).document.GetNamedBoolean(L"ok", false); } } catch (...) {}
    closed = true; state->live.store(false); state->changed.notify_all(); if (heartbeat.joinable()) heartbeat.request_stop();
    std::shared_ptr<const AffinitySamplePlan> retired_sample;
    { std::lock_guard lock(state->mutex); retired_sample = std::exchange(state->pending_affinity, {}); }
    try { server->close(L"isolated-close"); state->detector->close(); state->input->close(); state->accessibility->close(); state->captures->close(); cleanup_ok = server->wait_for_output(200) && released; } catch (...) { cleanup_ok = false; }
    return cleanup_ok;
  }
  std::shared_ptr<ScenarioState> state;
  std::shared_ptr<WindowService> windows;
  std::shared_ptr<InputGuardian> guardian;
  std::shared_ptr<Dispatcher> server;
 private:
  uint64_t next = 0;
  bool detector_started = false, closed = false, cleanup_ok = false;
  std::jthread heartbeat;
};
// HF-6: closed read-only facts once row 16's unchanged health wait has failed. One synchronous
// observation: no wait, retry, setup call, focus or input, and no event-derived detection bits.
WindowsListenerHealthFacts listener_health_facts(const UserInputService& detector, const UserInputDiagnostic& baseline) noexcept {
  WindowsListenerHealthFacts facts;
  try {
    facts.setup = detector.setup_status().state;
    const auto current = detector.diagnostic();
    facts.listener_changed = current.failure != baseline.failure || current.listener.failure != baseline.listener.failure ||
      current.listener.generation != baseline.listener.generation || !current.listener.installed || !current.listener.registered || !current.listener.alive;
    facts.context_changed = current.listener.context_generation != baseline.listener.context_generation;
    const auto started = GetTickCount64();
    const auto availability = observe_windows_availability(WindowsAvailabilityBackend::system());
    const auto foreground = GetForegroundWindow();
    facts.foreground_null = !foreground;
    DWORD pid = 0;
    const auto thread = foreground ? GetWindowThreadProcessId(foreground, &pid) : 0;
    if (thread && pid) {
      // The same query-only token read the listener's environment check makes for the foreground owner.
      const winrt::handle process{OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid)};
      if (process) { const auto token = observe_token(process.get()); facts.surface = windows_surface_state(availability, &token); }
    }
    facts.observe_slow = GetTickCount64() - started > 100;
  } catch (...) { facts.observe_exception = true; }
  return facts;
}
CaptureBitmap decode_png(const std::vector<uint8_t>& bytes) {
  require(!bytes.empty() && bytes.size() <= kMaxFrameBytes);
  winrt::com_ptr<IStream> stream; winrt::check_hresult(CreateStreamOnHGlobal(nullptr, TRUE, stream.put())); ULONG written = 0;
  winrt::check_hresult(stream->Write(bytes.data(), static_cast<ULONG>(bytes.size()), &written)); require(written == bytes.size()); LARGE_INTEGER origin{}; winrt::check_hresult(stream->Seek(origin, STREAM_SEEK_SET, nullptr));
  winrt::com_ptr<IWICImagingFactory> factory; winrt::check_hresult(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(factory.put())));
  winrt::com_ptr<IWICBitmapDecoder> decoder; winrt::check_hresult(factory->CreateDecoderFromStream(stream.get(), nullptr, WICDecodeMetadataCacheOnLoad, decoder.put())); UINT frames = 0; winrt::check_hresult(decoder->GetFrameCount(&frames)); require(frames == 1);
  winrt::com_ptr<IWICBitmapFrameDecode> frame; winrt::check_hresult(decoder->GetFrame(0, frame.put())); CaptureBitmap result; winrt::check_hresult(frame->GetSize(&result.width, &result.height)); require(result.width > 0 && result.height > 0 && uint64_t(result.width) * result.height <= 1024 * 1024);
  winrt::com_ptr<IWICFormatConverter> converter; winrt::check_hresult(factory->CreateFormatConverter(converter.put())); winrt::check_hresult(converter->Initialize(frame.get(), GUID_WICPixelFormat32bppBGRA, WICBitmapDitherTypeNone, nullptr, 0, WICBitmapPaletteTypeCustom));
  result.bgra.resize(static_cast<size_t>(result.width) * result.height * 4); winrt::check_hresult(converter->CopyPixels(nullptr, result.width * 4, static_cast<UINT>(result.bgra.size()), result.bgra.data())); require(result.valid()); return result;
}
struct Captured {
  CaptureReceipt receipt; CaptureBitmap image; JsonObject header;
  CaptureReadRoute read_route = CaptureReadRoute::none;
};
Captured capture(NativeScenario& native, HWND window) {
  JsonObject target; target.Insert(L"windowId", JsonValue::CreateStringValue(window_id(window)));
  JsonObject args = object(LR"({"budget":{"maxWidth":1024,"maxHeight":1024,"maxPixels":1048576},"format":"png"})"); args.Insert(L"target", target);
  const auto response = diagnostic_stage(L"window-capture-reply", [&] {
    auto reply = native.request(L"capture", args); NativeScenario::success(reply, L"window-capture-reply"); return reply;
  });
  const auto record = diagnostic_stage(L"window-capture-receipt", [&] {
    return native.state->captures->receipt(response.document.GetNamedString(L"captureId"), native.session());
  });
  const auto image = diagnostic_stage(L"png-decode", [&] {
    auto decoded = decode_png(response.image); require(decoded.width == record.width && decoded.height == record.height); return decoded;
  });
  return {record, image, response.document, response.read_route};
}
std::pair<int64_t, int64_t> image_point(const CaptureReceipt& frame, const WindowsRect& region) {
  require(frame.bounds.contains(region)); const auto x = static_cast<int64_t>(std::floor((double(region.x - frame.bounds.x) + double(region.width) / 2) * frame.image_scale)); const auto y = static_cast<int64_t>(std::floor((double(region.y - frame.bounds.y) + double(region.height) / 2) * frame.image_scale));
  require(x >= 0 && y >= 0 && x < frame.width && y < frame.height); return {x, y};
}
bool color(const Captured& captured, const WindowsRect& region, std::array<int, 3> expected) {
  const auto [x, y] = diagnostic_stage(capture_color_stage(CaptureColorStage::location, captured.read_route), [&] { return image_point(captured.receipt, region); });
  const auto offset = (static_cast<size_t>(y) * captured.image.width + static_cast<size_t>(x)) * 4;
  if (std::abs(int(captured.image.bgra[offset + 2]) - expected[0]) <= 8 && std::abs(int(captured.image.bgra[offset + 1]) - expected[1]) <= 8 && std::abs(int(captured.image.bgra[offset]) - expected[2]) <= 8) return true;
  // Classify the already-failed sample using only declared output masks. Values never reach reports.
  auto coverage = CaptureColorStage::mask_unknown;
  try {
    coverage = CaptureColorStage::unmasked;
    for (const auto& raw : captured.header.GetNamedArray(L"masked")) {
      const auto mask = raw.GetObject();
      const auto mx = signed_integer(mask.Lookup(L"x")), my = signed_integer(mask.Lookup(L"y"));
      const auto width = signed_integer(mask.Lookup(L"w")), height = signed_integer(mask.Lookup(L"h"));
      if (!mx || !my || !width || !height || !WindowsRect{*mx, *my, *width, *height}.valid()) { coverage = CaptureColorStage::mask_unknown; break; }
      if (WindowsRect{*mx, *my, *width, *height}.contains({x, y, 1, 1})) { coverage = CaptureColorStage::masked; break; }
    }
  } catch (...) { coverage = CaptureColorStage::mask_unknown; }
  throw ScenarioFailure{L"assertion_failed", std::wstring(capture_color_stage(coverage, captured.read_route)), L"unknown"};
}
JsonObject tree(NativeScenario& native, const WindowsTargetState& target) {
  JsonObject args = object(LR"({"maxNodes":100,"maxDepth":12})"); args.Insert(L"windowId", JsonValue::CreateStringValue(window_id(target.window))); const auto response = native.request(L"ui.tree", args); NativeScenario::success(response); return response.document;
}
JsonObject element(const JsonObject& snapshot, const WindowsRect& region, std::wstring_view role) {
  std::vector<JsonObject> found;
  for (const auto& raw : snapshot.GetNamedArray(L"nodes")) {
    if (raw.ValueType() != JsonValueType::Object) continue; const auto node = raw.GetObject(); if (node.GetNamedString(L"role", L"") != role || !node.HasKey(L"bounds")) continue;
    const auto bounds = node.GetNamedObject(L"bounds"); const auto x = signed_integer(bounds.Lookup(L"x")), y = signed_integer(bounds.Lookup(L"y")), width = signed_integer(bounds.Lookup(L"w")), height = signed_integer(bounds.Lookup(L"h"));
    if (x && y && width && height && WindowsRect{*x, *y, *width, *height} == region) found.push_back(node);
  }
  require(found.size() == 1); return found.front();
}
JsonObject ref_args(const JsonObject& element) { JsonObject args; args.Insert(L"ref", element.Lookup(L"ref")); return args; }
JsonObject input_target(const WindowsTargetState& target) {
  JsonObject args; args.Insert(L"pid", JsonValue::CreateNumberValue(target.pid)); args.Insert(L"windowId", JsonValue::CreateStringValue(window_id(target.window))); return args;
}
JsonObject click_args(const WindowsTargetState& target, const Captured& frame) {
  auto args = input_target(target); const auto [x, y] = image_point(frame.receipt, target.button); args.Insert(L"captureId", JsonValue::CreateStringValue(frame.receipt.id)); args.Insert(L"x", JsonValue::CreateNumberValue(static_cast<double>(x))); args.Insert(L"y", JsonValue::CreateNumberValue(static_cast<double>(y))); args.Insert(L"button", JsonValue::CreateStringValue(L"left")); args.Insert(L"count", JsonValue::CreateNumberValue(1)); args.Insert(L"modifiers", JsonArray{}); return args;
}
bool running_target(const NativeReply& reply, DWORD pid, HWND window) {
  NativeScenario::success(reply, L"apps-list-reply");
  return diagnostic_stage(L"apps-list-decode", [&] {
    for (const auto& raw : reply.document.GetNamedArray(L"apps")) { const auto app = raw.GetObject(); if (number(app.GetNamedObject(L"identity"), L"pid") != pid) continue;
      for (const auto& item : app.GetNamedArray(L"windows")) if (item.GetObject().GetNamedString(L"windowId", L"") == window_id(window)) return true;
    }
    return false;
  });
}
}

std::wstring windows_privileged_native_code(std::wstring_view code) {
  return std::find(windows_privileged_native_codes.begin(), windows_privileged_native_codes.end(), code) != windows_privileged_native_codes.end()
    ? std::wstring(code) : std::wstring(L"unknown");
}
void windows_privileged_inventory_failure(WindowsInventoryDiagnostic diagnostic) noexcept {
  const auto trace = capture_trace; if (trace) trace->record_native(diagnostic);
}
void windows_privileged_capture_read_failure(CaptureReadPhase phase) noexcept {
  const auto trace = capture_trace; if (trace) trace->record_read(phase);
}
std::wstring windows_privileged_settle_stage(bool context_available, const ServerSession& begun, const std::optional<ServerSession>& latest) {
  if (!context_available || !latest) return L"input-settle-context";
  // The pause itself rotates the observation epoch, so it settles before any scope comparison.
  if (latest->paused) return {};
  // A replaced scope drops the deferred verdict (UserInputService::deliver needs the same scope).
  if (latest->id != begun.id || latest->run_epoch != begun.run_epoch || latest->observation_epoch != begun.observation_epoch || latest->revision != begun.revision)
    return L"input-settle-session";
  return L"input-settle-verdict";
}
WindowsAffinityStale windows_privileged_affinity_hit(HWND root, HWND owner, HWND excluded) noexcept {
  if (root && root == excluded) return WindowsAffinityStale::none;
  if (!root) return WindowsAffinityStale::hit_null;
  return root == owner ? WindowsAffinityStale::hit_main : WindowsAffinityStale::hit_foreign;
}
WindowsAffinityStale windows_privileged_affinity_value(bool read, DWORD affinity) noexcept {
  if (!read) return WindowsAffinityStale::affinity_call;
  if (affinity == WDA_EXCLUDEFROMCAPTURE) return WindowsAffinityStale::none;
  if (affinity == WDA_MONITOR) return WindowsAffinityStale::affinity_monitor;
  return affinity == WDA_NONE ? WindowsAffinityStale::affinity_none : WindowsAffinityStale::affinity_other;
}
std::wstring_view windows_privileged_affinity_stale_stage(WindowsAffinityStale stale, bool during_capture) noexcept {
  static constexpr std::array<std::wstring_view, 17> plan{
    L"", L"affinity-plan-current-target-lost", L"affinity-plan-current-target-stale", L"affinity-plan-current-pid",
    L"affinity-plan-current-main-window", L"affinity-plan-current-excluded-window", L"affinity-plan-current-point-patch",
    L"affinity-plan-current-point-excluded", L"affinity-plan-current-owner", L"affinity-plan-current-hit-null",
    L"affinity-plan-current-hit-main", L"affinity-plan-current-hit-foreign", L"affinity-plan-current-affinity-call",
    L"affinity-plan-current-affinity-monitor", L"affinity-plan-current-affinity-none", L"affinity-plan-current-affinity-other",
    L"affinity-plan-current-exception"};
  static constexpr std::array<std::wstring_view, 17> capture{
    L"", L"affinity-capture-stale-target-lost", L"affinity-capture-stale-target-stale", L"affinity-capture-stale-pid",
    L"affinity-capture-stale-main-window", L"affinity-capture-stale-excluded-window", L"affinity-capture-stale-point-patch",
    L"affinity-capture-stale-point-excluded", L"affinity-capture-stale-owner", L"affinity-capture-stale-hit-null",
    L"affinity-capture-stale-hit-main", L"affinity-capture-stale-hit-foreign", L"affinity-capture-stale-affinity-call",
    L"affinity-capture-stale-affinity-monitor", L"affinity-capture-stale-affinity-none", L"affinity-capture-stale-affinity-other",
    L"affinity-capture-stale-exception"};
  const auto index = static_cast<size_t>(stale);
  const auto& stages = during_capture ? capture : plan;
  return index < stages.size() ? stages[index] : std::wstring_view{};
}
std::wstring_view windows_privileged_listener_health_stage(const WindowsListenerHealthFacts& facts) noexcept {
  // A throw left the other facts at their defaults, so it must not read as a foreground refusal.
  if (facts.observe_exception) return L"input-health-observe-exception";
  // Setup reads unavailable (a fail_locked ran, or the detector is closed, stopped or its listener
  // unhealthy): first the listener's own facts, then a native context rotation.
  if (facts.setup == UserInputSetupState::unavailable && facts.listener_changed) return L"input-health-unavailable-listener";
  if (facts.setup == UserInputSetupState::unavailable && facts.context_changed) return L"input-health-unavailable-context";
  // None ran: the pulse, challenge or freshness terms are left, which no read-only fact separates.
  if (facts.setup == UserInputSetupState::calibrating) return L"input-health-calibrating";
  if (facts.foreground_null) return L"input-health-no-foreground";
  if (facts.surface != WindowsSurfaceState::ready) return L"input-health-foreground-refused";
  if (facts.observe_slow) return L"input-health-observe-slow";
  // A clean post-failure observation: the cause was transient or is not visible to these facts.
  return L"input-health-ready";
}
std::wstring windows_privileged_origin_stage(std::wstring_view message, std::wstring_view fallback, std::wstring_view capture_stage) {
  if (message == L"The computer session changed during the operation.") return L"authority-completion";
  if (message == L"The native observation changed before delivery.") return L"authority-delivery";
  // Dispatcher pause cancellations of the active request (server.cpp physical_input, input_detection).
  if (message == L"Native input detection became unavailable.") return L"authority-paused-detection";
  if (message == L"Physical input paused the task.") return L"authority-paused-physical";
  static constexpr std::array<std::wstring_view, 4> trace_stages{L"capture-inventory-initial", L"capture-inventory-refresh", L"capture-native-read", L"capture-commit-current"};
  if (std::find(trace_stages.begin(), trace_stages.end(), capture_stage) != trace_stages.end()) return std::wstring(capture_stage);
  for (unsigned index = 1; index < static_cast<unsigned>(WindowsInventoryDiagnostic::count); ++index)
    if (capture_stage == windows_inventory_diagnostic_stage(static_cast<WindowsInventoryDiagnostic>(index))) return std::wstring(capture_stage);
  for (unsigned index = 1; index < static_cast<unsigned>(CaptureReadPhase::count); ++index)
    if (capture_stage == capture_read_stage(static_cast<CaptureReadPhase>(index))) return std::wstring(capture_stage);
  if (message == L"The native capture changed. Take a new screenshot.") return L"capture-service";
  if (message == L"The native capture is unavailable. Check Windows Privacy & security settings.") return L"capture-native";
  if (std::find(windows_privileged_stages.begin(), windows_privileged_stages.end(), fallback) != windows_privileged_stages.end()) return std::wstring(fallback);
  return {};
}
std::wstring windows_privileged_capture_diagnostic(CaptureBackend backend, const std::function<void(CaptureBackend&)>& operation) {
  const auto trace = std::make_shared<CaptureFailureTrace>(); CaptureTraceScope scope(trace);
  auto observed = diagnostic_capture_backend(std::move(backend)); operation(observed); return trace->recorded();
}
bool windows_privileged_response_failure(const JsonObject& reply, std::wstring_view code) noexcept {
  try {
    return !reply.GetNamedBoolean(L"ok", true) && reply.GetNamedString(L"code", L"") == code;
  } catch (...) { return false; }
}
bool windows_privileged_affinity_sample_verified(std::optional<bool> native_sample, const CaptureBitmap& image,
    const CaptureReceipt& receipt, const JsonObject& header, const WindowsRect& region) noexcept {
  try {
    if (!native_sample || !*native_sample || !image.valid() || image.width != receipt.width || image.height != receipt.height) return false;
    const auto fit = fit_capture(receipt.bounds, {1024, 1024, 1'048'576});
    if (receipt.width != fit.width || receipt.height != fit.height || receipt.image_scale != fit.scale) return false;
    const auto [x, y] = image_point(receipt, region);
    const auto masks = header.GetNamedArray(L"masked"); if (masks.Size() > 4096) return false;
    bool masked = false;
    for (const auto& raw : masks) {
      const auto value = raw.GetObject(); if (value.Size() != 4) return false;
      const auto mx = signed_integer(value.Lookup(L"x")), my = signed_integer(value.Lookup(L"y"));
      const auto width = signed_integer(value.Lookup(L"w")), height = signed_integer(value.Lookup(L"h"));
      if (!mx || !my || !width || !height) return false;
      const WindowsRect mask{*mx, *my, *width, *height};
      if (!mask.valid() || !WindowsRect{0, 0, image.width, image.height}.contains(mask)) return false;
      masked = masked || mask.contains(WindowsRect{x, y, 1, 1});
    }
    if (!masked) return fixture_color(image, static_cast<uint32_t>(x), static_cast<uint32_t>(y));
    const auto offset = (static_cast<size_t>(y) * image.width + static_cast<size_t>(x)) * 4;
    return image.bgra[offset] == 0 && image.bgra[offset + 1] == 0 && image.bgra[offset + 2] == 0 && image.bgra[offset + 3] == 255;
  } catch (...) { return false; }
}

WindowsPrivilegedRunAuthority::WindowsPrivilegedRunAuthority(std::function<bool()> parent_current)
  : parent_current_(std::move(parent_current)) {}
bool WindowsPrivilegedRunAuthority::admit() noexcept {
  if (revoked_.load()) return false;
  bool live = false; try { live = parent_current_ && parent_current_(); } catch (...) {}
  if (!live) { revoke(); return false; }
  admitted_.store(true); return current();
}
bool WindowsPrivilegedRunAuthority::current() const noexcept {
  if (!admitted_.load() || revoked_.load()) return false;
  bool live = false; try { live = parent_current_ && parent_current_(); } catch (...) {}
  if (!live) revoked_.store(true);
  return live && !revoked_.load();
}
void WindowsPrivilegedRunAuthority::revoke() noexcept { revoked_.store(true); }

bool windows_privileged_reason(std::wstring_view reason) noexcept {
  static constexpr std::array reasons{L"isolation_required", L"elevated_helper", L"noninteractive_desktop", L"capture_blocked", L"input_detection_unavailable", L"foreground_unavailable", L"affinity_unavailable", L"target_not_installed", L"hardware_input_required", L"target_unavailable", L"target_validation_failed", L"target_spawn_failed", L"target_state_invalid", L"target_control_invalid", L"target_token_invalid", L"target_manifest_invalid", L"target_window_failed", L"target_report_failed", L"target_control_failed", L"target_exited", L"target_not_ready", L"assertion_failed", L"native_operation_failed", L"deadline_exceeded", L"cleanup_failed", L"dependency_failed", L"physical_takeover"};
  return std::find(reasons.begin(), reasons.end(), reason) != reasons.end();
}
bool windows_privileged_skip_reason(std::wstring_view reason) noexcept {
  static constexpr std::array reasons{L"isolation_required", L"elevated_helper", L"noninteractive_desktop", L"capture_blocked", L"input_detection_unavailable", L"foreground_unavailable", L"affinity_unavailable", L"target_not_installed", L"hardware_input_required", L"physical_takeover"};
  return std::find(reasons.begin(), reasons.end(), reason) != reasons.end();
}
bool WindowsPrivilegedReport::valid() const noexcept {
  if (checks.size() != windows_privileged_checks.size()) return false;
  for (size_t index = 0; index < checks.size(); ++index) {
    const auto& check = checks[index];
    if (check.name != windows_privileged_checks[index] || (check.ok && check.skipped) ||
        (check.skipped && !windows_privileged_skip_reason(check.detail)) || (!check.detail.empty() && !windows_privileged_reason(check.detail))) return false;
    if (!check.stage.empty() || !check.native_code.empty()) {
      if (check.ok || check.skipped || check.detail.empty() ||
          std::find(windows_privileged_stages.begin(), windows_privileged_stages.end(), check.stage) == windows_privileged_stages.end() ||
          std::find(windows_privileged_native_codes.begin(), windows_privileged_native_codes.end(), check.native_code) == windows_privileged_native_codes.end()) return false;
    }
  }
  return true;
}
int WindowsPrivilegedReport::exit_code() const noexcept {
  if (!valid() || std::any_of(checks.begin(), checks.end(), [](const auto& check) { return !check.ok && !check.skipped; })) return 1;
  return std::any_of(checks.begin(), checks.end(), [](const auto& check) { return check.skipped; }) ? 77 : 0;
}
JsonObject WindowsPrivilegedReport::wire() const {
  JsonArray values; const bool coherent = valid();
  for (size_t index = 0; index < windows_privileged_checks.size(); ++index) {
    const auto check = coherent ? checks[index] : WindowsPrivilegedCheck{std::wstring(windows_privileged_checks[index]), false, false, L"native_operation_failed"};
    JsonObject value; value.Insert(L"name", JsonValue::CreateStringValue(check.name)); value.Insert(L"ok", JsonValue::CreateBooleanValue(check.ok)); if (check.skipped) value.Insert(L"skipped", JsonValue::CreateBooleanValue(true)); if (!check.detail.empty()) value.Insert(L"detail", JsonValue::CreateStringValue(check.detail));
    if (!check.stage.empty()) { value.Insert(L"stage", JsonValue::CreateStringValue(check.stage)); value.Insert(L"nativeCode", JsonValue::CreateStringValue(check.native_code)); }
    values.Append(value);
  }
  JsonObject result; result.Insert(L"checks", values); return result;
}
void WindowsPrivilegedReport::skip_unrun(std::wstring_view reason) {
  if (!valid() || !windows_privileged_skip_reason(reason)) return;
  for (auto& check : checks) if (!check.ok && !check.skipped && check.detail == L"dependency_failed") {
    check.skipped = true; check.detail = reason;
  }
}
WindowsPrivilegedReport WindowsPrivilegedReport::skipped(std::wstring_view reason) {
  WindowsPrivilegedReport result; for (const auto name : windows_privileged_checks) result.checks.push_back({std::wstring(name), false, true, std::wstring(reason)}); return result;
}
WindowsPrivilegedReport run_windows_privileged_self_test(const Command& command, std::shared_ptr<HelperLifecycle>* lifetime) noexcept {
  WindowsPrivilegedReport report; for (const auto name : windows_privileged_checks) report.checks.push_back({std::wstring(name), false, false, L"dependency_failed"});
  std::shared_ptr<WindowsTargetClient> target; std::unique_ptr<NativeScenario> native;
  std::shared_ptr<HelperLifecycle> lifecycle;
  std::shared_ptr<WindowsPrivilegedRunAuthority> authority;
  std::shared_ptr<PrivilegedRunCleanup> cleanup;
  const auto finish_report = [&](WindowsPrivilegedReport completed) {
    if (cleanup) cleanup->revoke();
    if (lifetime) *lifetime = lifecycle;
    return completed;
  };
  const auto run = [&](size_t index, const auto& body) { try { body(); report.checks[index] = {std::wstring(windows_privileged_checks[index]), true, false, {}}; } catch (const ScenarioSkip& skip) { report.checks[index] = {std::wstring(windows_privileged_checks[index]), false, true, skip.reason}; } catch (const ScenarioFailure& failure) { report.checks[index] = {std::wstring(windows_privileged_checks[index]), false, false, failure.reason, failure.stage, failure.native_code}; } catch (const Failure& failure) { report.checks[index] = {std::wstring(windows_privileged_checks[index]), false, false, windows_privileged_reason(failure.code) ? failure.code : L"native_operation_failed"}; } catch (...) { report.checks[index] = {std::wstring(windows_privileged_checks[index]), false, false, L"native_operation_failed"}; } };
  try {
    if (command.target.empty() || !lifetime) throw ScenarioFailure{L"target_validation_failed"};
    // No serving/stdio pipe exists in this mode. Hold the actual kernel parent/start witness and
    // arm its independent exit fuse before file hashes, Authenticode or target admission can stall.
    cleanup = std::make_shared<PrivilegedRunCleanup>();
    const auto parent = immediate_parent();
    lifecycle = std::make_shared<HelperLifecycle>(parent, [owned = cleanup](StopReason) { owned->revoke(); });
    const std::weak_ptr<HelperLifecycle> weak_lifecycle = lifecycle;
    const std::weak_ptr<PrivilegedRunCleanup> weak_cleanup = cleanup;
    authority = std::make_shared<WindowsPrivilegedRunAuthority>([weak_lifecycle, weak_cleanup] {
      const auto lifetime = weak_lifecycle.lock(); const auto owned = weak_cleanup.lock();
      return lifetime && owned && !owned->revoked.load() && !lifetime->stopping() && lifetime->parent_current();
    });
    cleanup->add([active = authority] { active->revoke(); });
    const auto authenticated = verify_parent(parent);
    if (!lifecycle->bind_parent(authenticated) || !authority->admit()) throw ScenarioFailure{L"target_validation_failed"};
    try { verify_windows_target_artifacts(command.target); } catch (...) { throw ScenarioFailure{L"target_validation_failed"}; }
    if (!authority->current()) throw ScenarioFailure{L"target_validation_failed"};
    // Artifact admission precedes every skip, and this explicit opt-in precedes every window/input.
    if (!isolated()) return finish_report(WindowsPrivilegedReport::skipped(L"isolation_required"));
    const auto availability = observe_windows_availability(WindowsAvailabilityBackend::system());
    if (!availability.helper) throw ScenarioFailure{L"native_operation_failed"};
    if (!windows_helper_may_serve(*availability.helper)) return finish_report(WindowsPrivilegedReport::skipped(L"elevated_helper"));
    if (!windows_desktop_available(availability.desktop)) return finish_report(WindowsPrivilegedReport::skipped(L"noninteractive_desktop"));
    if (!authority->current()) throw ScenarioFailure{L"target_validation_failed"};
    try { target = WindowsTargetClient::launch(command.target, [active = authority] { return active->current(); }); } catch (const Failure& failure) { throw ScenarioFailure{windows_privileged_reason(failure.code) ? failure.code : L"target_spawn_failed"}; } catch (...) { throw ScenarioFailure{L"target_spawn_failed"}; }
    cleanup->add([owned = target] { (void)owned->close(); });
    if (!authority->current()) throw ScenarioFailure{L"target_validation_failed"};
    const auto initial = target->request(); require(valid_windows_target_state(initial)); native = std::make_unique<NativeScenario>(initial, authority, cleanup);
    report.checks[0] = {std::wstring(windows_privileged_checks[0]), true, false, {}};
    native->settle_input_detection();
    run(1, [&] {
      const auto reply = diagnostic_stage(L"apps-list-request", [&] { return native->request(L"apps.list", object(LR"({"installed":false})")); });
      diagnostic_stage(L"apps-list-target", [&] { require(running_target(reply, initial.pid, initial.window)); });
    });
    run(2, [&] {
      diagnostic_stage(L"installed-list-reply", [&] {
        const auto reply = native->request(L"apps.list", object(LR"({"installed":true})")); NativeScenario::success(reply, L"installed-list-reply");
        require(running_target(reply, initial.pid, initial.window));
      });
      const auto applications = diagnostic_stage(L"installed-list-native", [&] {
        return WindowsBackend::system(windows_child_shell).list(true, [&] { return target->current(); });
      });
      const auto found = std::find_if(applications.begin(), applications.end(), [&](const auto& app) { return app.owner && app.owner->process.pid == initial.pid && app.installed.has_value(); });
      if (found == applications.end()) throw ScenarioSkip{L"target_not_installed"};
      diagnostic_stage(L"installed-seal", [&] { require(windows_file_current(*found->installed)); });
    });
    const bool input_ready = native->await_input();
    if (input_ready && GetForegroundWindow() != initial.window) {
      auto args = input_target(initial); args.Remove(L"pid"); (void)native->request(L"window.focus", native->phase(args));
    }
    run(3, [&] { if (windows_capture_blocked(availability)) throw ScenarioSkip{L"capture_blocked"}; const auto state = target->request(); require(color(capture(*native, state.window), state.patch, {32, 128, 192})); });
    run(4, [&] {
      if (windows_capture_blocked(availability)) throw ScenarioSkip{L"capture_blocked"}; const auto state = target->request(); if (!state.affinity) throw ScenarioSkip{L"affinity_unavailable"};
      diagnostic_stage(L"affinity-show", [&] { target->request(WindowsTargetAction::show_excluded); });
      try {
        const auto shown = target->request(); require(shown.excluded_visible); const auto session = native->session(); const auto frame = capture(*native, shown.window); require(color(frame, shown.patch, {32, 128, 192}));
        const auto response = diagnostic_stage(L"display-capture-reply", [&] {
          auto reply = native->capture_affinity_display(frame.receipt, shown, target); NativeScenario::success(reply, L"display-capture-reply"); return reply;
        });
        const auto record = diagnostic_stage(L"display-capture-receipt", [&] { return native->state->captures->receipt(response.document.GetNamedString(L"captureId"), session); });
        const auto image = diagnostic_stage(L"png-decode", [&] { return decode_png(response.image); }); const Captured display{record, image, response.document, response.read_route};
        diagnostic_stage(L"affinity-fixture-current", [&] {
          const auto fresh = target->request();
          require(target->current() && fresh.pid == shown.pid && fresh.parent == shown.parent && fresh.window == shown.window && fresh.excluded == shown.excluded &&
            fresh.bounds == shown.bounds && fresh.patch == shown.patch && fresh.excluded_bounds == shown.excluded_bounds && fresh.visible && !fresh.minimized && fresh.affinity && fresh.excluded_visible &&
            native->state->available() && native->state->captures->current(record, native->session()));
        });
        // A plan that went stale during the display read names its first closed term instead.
        if (!response.affinity_sample && response.affinity_stale != WindowsAffinityStale::none)
          diagnostic_stage(windows_privileged_affinity_stale_stage(response.affinity_stale, true), [&] { require(false); });
        diagnostic_stage(L"affinity-native-sample-missing", [&] { require(response.affinity_sample.has_value()); });
        diagnostic_stage(L"affinity-native-sample-mismatch", [&] { require(*response.affinity_sample); });
        diagnostic_stage(L"affinity-display-proof", [&] {
          require(display.read_route == CaptureReadRoute::screen && windows_privileged_affinity_sample_verified(response.affinity_sample, display.image, display.receipt, display.header, shown.excluded_bounds));
        });
      } catch (...) { target->request(WindowsTargetAction::hide_excluded); throw; }
      diagnostic_stage(L"affinity-hide", [&] { target->request(WindowsTargetAction::hide_excluded); });
    });
    run(5, [&] {
      native->require_input(initial.window); const auto state = target->request(); const auto node = element(tree(*native, state), state.button, L"Button"); auto args = ref_args(node); args.Insert(L"action", JsonValue::CreateStringValue(L"Invoke")); NativeScenario::success(native->request(L"ui.perform", native->phase(args))); require(target->request().counter == state.counter + 1);
    });
    run(6, [&] {
      native->require_input(initial.window); const auto state = target->request(); const auto node = element(tree(*native, state), state.plain, L"Edit"); auto args = ref_args(node); args.Insert(L"value", JsonValue::CreateStringValue(L"Vector fixture value")); NativeScenario::success(native->request(L"ui.setValue", native->phase(args))); require(target->request().text == summarize_windows_target_text(L"Vector fixture value"));
      const auto fresh = element(tree(*native, target->request()), state.plain, L"Edit"); require(fresh.GetNamedString(L"value", L"") == L"Vector fixture value");
    });
    run(7, [&] {
      native->require_input(initial.window); const auto state = target->request(WindowsTargetAction::focus_secure); const auto node = element(tree(*native, state), state.secure, L"Edit"); require(node.GetNamedBoolean(L"secure", false) && !node.HasKey(L"value"));
      auto set = ref_args(node); set.Insert(L"value", JsonValue::CreateStringValue(L"refused fixture value")); require(NativeScenario::failure(native->request(L"ui.setValue", native->phase(set)), L"secure_field"));
      auto args = input_target(state); args.Insert(L"text", JsonValue::CreateStringValue(L"refused fixture text")); require(NativeScenario::failure(native->request(L"input.type", native->phase(args)), L"secure_field"));
      const auto after = target->request(); require(after.secret == state.secret && after.key_downs == state.key_downs && after.key_ups == state.key_ups);
      target->request(WindowsTargetAction::focus_plain);
    });
    run(8, [&] {
      native->require_input(initial.window); const auto state = target->request(); const auto frame = capture(*native, state.window); NativeScenario::success(native->request(L"input.click", native->phase(click_args(state, frame))));
      const auto after = target->request(); require(after.counter == state.counter + 1 && after.button_downs == state.button_downs + 1 && after.button_ups == state.button_ups + 1 && after.held_buttons == 0);
    });
    run(9, [&] {
      native->require_input(initial.window); auto state = target->request(); const auto node = element(tree(*native, state), state.plain, L"Edit"); auto set = ref_args(node); set.Insert(L"value", JsonValue::CreateStringValue(L"")); NativeScenario::success(native->request(L"ui.setValue", native->phase(set))); state = target->request(WindowsTargetAction::focus_plain);
      auto args = input_target(state); const std::wstring text = L"Vector \u00e9 \u03bb \U0001f680"; args.Insert(L"text", JsonValue::CreateStringValue(text)); NativeScenario::success(native->request(L"input.type", native->phase(args))); const auto after = target->request(); require(after.text == summarize_windows_target_text(text) && after.held_keys == 0 && after.key_downs > state.key_downs && after.key_ups > state.key_ups);
    });
    run(10, [&] {
      native->require_input(initial.window); const auto state = target->request(); const auto frame = capture(*native, state.window); const auto moved = target->request(WindowsTargetAction::move_window); require(moved.bounds != state.bounds);
      require(NativeScenario::failure(native->request(L"input.click", native->phase(click_args(state, frame))), L"stale_frame")); const auto after = target->request(); require(after.counter == state.counter && after.button_downs == state.button_downs);
    });
    run(11, [&] {
      native->require_input(initial.window); const auto before = target->request(WindowsTargetAction::focus_plain); auto args = input_target(before); JsonArray combo; combo.Append(JsonValue::CreateStringValue(L"shift")); combo.Append(JsonValue::CreateStringValue(L"arrowleft")); args.Insert(L"combo", combo); args.Insert(L"ms", JsonValue::CreateNumberValue(1000));
      const auto held = native->begin(L"input.hold", native->phase(args)); const auto deadline = GetTickCount64() + 500; bool observed = false;
      do { if (target->request().held_keys > 0) { observed = true; break; } std::this_thread::sleep_for(std::chrono::milliseconds(5)); } while (GetTickCount64() < deadline);
      require(observed); NativeScenario::success(native->request(L"cancel")); const auto interrupted = native->wait(held, 1000); require(!interrupted.document.GetNamedBoolean(L"ok", true));
      const auto after = target->request(); require(after.held_keys == 0 && after.held_buttons == 0 && after.key_ups > before.key_ups);
      const auto released = native->request(L"input.releaseAll"); NativeScenario::success(released); require(number(released.document, L"released") == 0);
    });
    run(12, [&] { if (!input_ready) throw ScenarioSkip{L"input_detection_unavailable"}; require(native->state->detector->foreground_ready(native->session())); });
    run(13, [&] { throw ScenarioSkip{L"hardware_input_required"}; });
    run(15, [&] {
      // Three independently required fresh processes, not retries: any failed acquisition
      // immediately fails this case. No pixels, nonce, device or deadline is reused.
      for (size_t acquisition = 0; acquisition < 3; ++acquisition) {
        const auto available = observe_windows_availability(WindowsAvailabilityBackend::system());
        if (windows_capture_blocked(available)) throw ScenarioSkip{L"capture_blocked"};
        const auto shown = target->request();
        require(valid_windows_target_state(shown) && shown.pid == initial.pid && shown.window == initial.window &&
          target->pid() == shown.pid && shown.visible && !shown.minimized && !shown.excluded_visible);
        const auto window = WindowsBackend::system(windows_child_shell).observe(shown.window);
        const auto current = [active = native->state, owned = target, window] {
          return active->available() && owned->current() && windows_window_current(window);
        };
        diagnostic_stage(L"capture-window-current", [&] {
          require(current() && window.hwnd == shown.window && window.surface == shown.window &&
            window.owner.process.pid == shown.pid && window.physical_owner.process.pid == shown.pid &&
            window.window_class == windows_target_class && window.bounds == shown.bounds && window.bounds.contains(shown.patch));
          require_windows_capture(available, &window.owner.process.token);
          require_windows_capture(available, &window.physical_owner.process.token);
          WindowsSessionPolicy(native->session()).require(window, WindowsPolicyOperation::capture);
        });
        const auto trace = std::make_shared<CaptureFailureTrace>(); CaptureTraceScope scope(trace);
        const auto backend = diagnostic_capture_backend(CaptureBackend::system(windows_privileged_inventory_failure, windows_privileged_capture_read_failure));
        CaptureBitmap image;
        try {
          // Force the production one-shot worker even if the ordinary service would read the screen.
          // The read owns its unchanged acquisition deadline; this check never retries or warms it.
          image = backend.read(CaptureReadRequest{shown.patch, window, true}, current);
        } catch (const Failure& failure) {
          throw ScenarioFailure{windows_privileged_reason(failure.code) ? failure.code : L"native_operation_failed",
            windows_privileged_origin_stage(failure.message, L"capture-native-read", trace->recorded()), windows_privileged_native_code(failure.code)};
        } catch (...) {
          const auto stage = trace->recorded();
          throw ScenarioFailure{L"native_operation_failed", stage.empty() ? std::wstring(L"capture-native-read") : stage, L"unknown"};
        }
        diagnostic_stage(L"capture-color-unmasked-window", [&] {
          require(trace->read_route.load() == CaptureReadRoute::window && image.valid() &&
            image.width == static_cast<uint32_t>(shown.patch.width) && image.height == static_cast<uint32_t>(shown.patch.height));
          require(fixture_color(image, image.width / 2, image.height / 2));
        });
        diagnostic_stage(L"capture-window-current", [&] {
          const auto fresh = target->request();
          require(current() && valid_windows_target_state(fresh) && fresh.pid == shown.pid && fresh.window == shown.window &&
            fresh.bounds == shown.bounds && fresh.patch == shown.patch && fresh.visible && !fresh.minimized && !fresh.excluded_visible);
          WindowsSessionPolicy(native->session()).require(window, WindowsPolicyOperation::capture);
          require(current());
        });
      }
    });
    run(16, [&] {
      // The real passive listener/route health path is independently testable without
      // fabricating hardware calibration or enabling a foreground mutation.
      const auto detector = native->state->detector;
      struct ResetSetup { std::shared_ptr<UserInputService> detector; ~ResetSetup() { detector->setup_reset(); } } reset{detector};
      diagnostic_stage(L"input-listener-authority", [&] { require(native->state->available()); });
      diagnostic_stage(L"input-listener-target", [&] { require(target->current()); });
      const auto diagnostic = detector->diagnostic();
      if (!diagnostic.start_succeeded || diagnostic.closed || diagnostic.failure != UserInputFailure::none) {
        const auto failure = diagnostic.closed ? UserInputFailure::service_closed : diagnostic.failure;
        const auto stage = user_input_failure_stage(failure);
        diagnostic_stage(stage.empty() ? L"input-listener-start-outcome" : stage, [&] { require(false); });
      }
      diagnostic_stage(L"input-listener-start-outcome", [&] { require(diagnostic.start_attempted && diagnostic.start_succeeded); });
      diagnostic_stage(L"input-listener-installed", [&] { require(diagnostic.listener.installed); });
      diagnostic_stage(L"input-listener-registered", [&] { require(diagnostic.listener.registered); });
      diagnostic_stage(L"input-listener-alive", [&] { require(diagnostic.listener.alive); });
      diagnostic_stage(L"input-listener-generation", [&] { require(diagnostic.listener.generation != 0); });
      diagnostic_stage(L"input-listener-context", [&] { require(diagnostic.listener.context_generation != 0); });
      diagnostic_stage(L"input-listener-setup", [&] {
        require(detector->setup_start());
      });
      diagnostic_stage(L"input-listener-health", [&] {
        const auto deadline = GetTickCount64() + 750;
        while (native->state->available() && target->current() && !detector->listener_health_ready() && GetTickCount64() < deadline)
          std::this_thread::sleep_for(std::chrono::milliseconds(5));
        diagnostic_stage(L"input-health-context", [&] { require(native->state->available()); });
        diagnostic_stage(L"input-health-target", [&] { require(target->current()); });
        if (!detector->listener_health_ready())
          diagnostic_stage(windows_privileged_listener_health_stage(listener_health_facts(*detector, diagnostic)), [&] { require(false); });
      });
      diagnostic_stage(L"input-calibration-required", [&] {
        const auto status = detector->setup_status();
        if (status.mouse || status.keyboard) throw ScenarioSkip{L"physical_takeover"};
        require(status.state != UserInputSetupState::ready && !detector->foreground_ready(native->session()));
      });
    });
  } catch (const ScenarioFailure& failure) { report.checks[0] = {std::wstring(windows_privileged_checks[0]), false, false, failure.reason, failure.stage, failure.native_code}; }
  catch (const ScenarioSkip& skip) { report.skip_unrun(skip.reason); }
  catch (...) { report.checks[0] = {std::wstring(windows_privileged_checks[0]), false, false, L"native_operation_failed"}; }
  const bool native_closed = !native || native->close(); bool input_released = !target;
  if (target) try {
    const auto deadline = GetTickCount64() + 750;
    do { const auto observed = target->request(); if (observed.held_keys == 0 && observed.held_buttons == 0) { input_released = true; break; } std::this_thread::sleep_for(std::chrono::milliseconds(10)); } while (GetTickCount64() < deadline);
  } catch (...) {}
  const bool target_closed = !target || target->close(); const bool cleaned = native_closed && input_released && target_closed;
  report.checks[14] = {std::wstring(windows_privileged_checks[14]), cleaned, false, cleaned ? L"" : L"cleanup_failed"}; return finish_report(std::move(report));
}
}
