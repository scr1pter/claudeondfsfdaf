#pragma once
#include "availability.h"
#include "server.h"
#include <array>
#include <atomic>
#include <memory>

namespace vector::computer {
enum class UserInputOrigin { unknown, hardware, injected };
enum class UserInputKind { pointer, click, scroll, key_down, key_up, configuration };
enum class UserInputModifier : uint8_t { none, control_left, control_right, alt_left, alt_right, shift_left, shift_right, meta_left, meta_right };
enum class UserInputReadiness { unavailable, pending, ready };
enum class UserInputSetupState { needs_calibration, calibrating, ready, unavailable };
// Closed diagnostic metadata only. These values never participate in readiness or input ownership.
enum class UserInputFailure {
  none, runtime_events, runtime_observations, runtime_timer, native_owner, native_generation,
  native_events, native_thread, native_class, native_window, native_routes_query, native_routes_existing,
  native_register, native_readback, native_ready_timeout, native_status, native_failed, native_wait,
  native_route_lost, native_quit, service_start, service_closed,
  native_readback_query, native_readback_mouse_missing, native_readback_keyboard_missing,
  native_readback_mouse_target, native_readback_keyboard_target, native_readback_devnotify_both,
  native_readback_devnotify_mouse, native_readback_devnotify_keyboard, native_readback_mouse_flags,
  native_readback_keyboard_flags, native_readback_closed, count
};
std::wstring_view user_input_failure_stage(UserInputFailure)noexcept;
// Why a verified mouse and Shift check stopped counting. It only explains: nothing here keeps or renews a check.
enum class UserInputLoss { none, locked_or_prompt, elevated_app, no_window, device_changed, listener_lost, check_expired, unknown };
std::wstring_view user_input_loss_name(UserInputLoss)noexcept;
struct UserInputRouteReadback {
  bool query_ok=false,closed=false,mouse_present=false,keyboard_present=false,mouse_target=false,keyboard_target=false;
  DWORD mouse_flags=0,keyboard_flags=0;
};
// Production keeps this witness inside NativeListener and publishes only after the actual write.
// Pure tests may exercise its structural lifetime; a witness never proves hardware calibration.
class UserInputRouteWriteWitness final {
 public:
  bool publish(uint64_t generation,HWND target,const std::array<RAWINPUTDEVICE,2>& requested)noexcept;
  bool current(uint64_t generation,HWND target)const noexcept;
  void retire()noexcept;
 private:
  enum class Phase { empty,writing,live,retired };
  static bool valid(HWND,const std::array<RAWINPUTDEVICE,2>&)noexcept;
  std::atomic<Phase> phase_{Phase::empty};
  uint64_t generation_=0;HWND target_=nullptr;std::array<RAWINPUTDEVICE,2> requested_{};
};
UserInputFailure user_input_route_failure(const UserInputRouteReadback&,const UserInputRouteWriteWitness* own_write=nullptr,uint64_t generation=0,HWND target=nullptr)noexcept;
struct UserInputSetupStatus {
  UserInputSetupState state=UserInputSetupState::needs_calibration;
  bool mouse=false,keyboard=false;
  UserInputLoss lost=UserInputLoss::none;
};
// The desktop app refuses a setup reply with an unknown key, so lost is sent only to a caller that asked for it.
JsonObject user_input_setup_fields(const UserInputSetupStatus&,bool detail);
UserInputOrigin classify_user_input_origin(const INPUT_MESSAGE_SOURCE&,bool known,DWORD raw_type)noexcept;
struct UserInputCursor {
  int64_t x=0,y=0;
  uintptr_t monitor=0;
  double dpi_scale=0;
};
struct UserInputSample {
  UserInputKind kind=UserInputKind::configuration;
  UserInputOrigin origin=UserInputOrigin::unknown;
  uint64_t listener_generation=0,observed_at_ms=0;
  uint32_t extra_information=0;
  std::optional<UserInputCursor> cursor;
  // Ephemeral Stop/Shift-calibration recognition only. No ordinary key history reaches events/logs.
  WORD virtual_key=0;
  UserInputModifier modifier=UserInputModifier::none;
  bool motion_only=false;
  uint64_t context_generation=0;
  // Set only on configuration samples.
  UserInputLoss loss=UserInputLoss::unknown;
};
struct UserInputListenerStatus {
  bool installed=false,registered=false,alive=false;
  uint64_t generation=0;
  uint64_t context_generation=0;
  UserInputFailure failure=UserInputFailure::none;
};
struct UserInputDiagnostic {
  bool start_attempted=false,start_succeeded=false,closed=false;
  UserInputFailure failure=UserInputFailure::none;
  UserInputListenerStatus listener;
};
struct UserInputChord { WORD key=0; uint32_t modifiers=0; bool operator==(const UserInputChord&)const=default; };
std::optional<UserInputChord> parse_user_input_chord(std::wstring_view);
struct UserInputEnvironment {
  WindowsSurfaceState state=WindowsSurfaceState::unavailable;
  uint64_t observed_at_ms=0;
  uint64_t context_generation=0;
  bool no_window=false;
  // Why context_generation last moved on. It says nothing about state.
  UserInputLoss moved=UserInputLoss::none;
};
UserInputLoss user_input_environment_loss(const UserInputEnvironment&)noexcept;
// Private listener-thread metadata, never a raw input event or evidence of recent hardware delivery.
struct UserInputHealthChallenge {
  uint64_t listener_generation=0,context_generation=0,scope_ticket=0;
  uint64_t run_epoch=0,observation_epoch=0,revision=0,sequence=0,sent_at_ms=0,deadline_ms=0;
  bool operator==(const UserInputHealthChallenge&)const=default;
};
struct UserInputHealthReceipt {
  UserInputHealthChallenge challenge;
  UserInputEnvironment environment;
  uint64_t observed_at_ms=0;
  bool healthy=false;
};
struct UserInputBackend {
  // Constructors are inert. Only a verified serving worker calls start. The native callback copies
  // bounded structural Raw Input facts; no Dispatcher, UIA, trust, capture or content work runs there.
  std::function<bool(std::function<void(UserInputSample)>,std::function<void(UserInputHealthReceipt)>)> start;
  std::function<UserInputListenerStatus()> status;
  std::function<UserInputEnvironment()> environment;
  // Consumed on the same raw listener thread after bounded pumping and actual route/context checks.
  std::function<bool(const UserInputHealthChallenge&)> health;
  std::function<void()> close;
  static UserInputBackend system();
};
struct UserInputCallbacks {
  // Enqueued off the Raw Input callback. Dispatcher owns exact scope, local revocation, actual
  // input cleanup and final wire publication; callback false means the original scope was retired.
  std::function<bool(const JsonObject&,const ServerSession&,bool takeover)> physical;
  std::function<bool(std::wstring_view by,const ServerSession&)> stop;
  std::function<bool(bool alive,std::wstring_view reason,const ServerSession&,std::wstring_view detail)> detection;
  // Enqueue-only wake for a bounded pending-readiness operation; never an implicit Resume.
  std::function<void(const ServerSession&)> readiness_changed;
};
class UserInputService final {
 public:
  using Task=std::function<void()>;
  using Execute=std::function<void(Task)>;
  using Cancel=std::function<void()>;
  using Schedule=std::function<Cancel(uint32_t,Task)>;
  explicit UserInputService(uint64_t private_marker,UserInputCallbacks,
                            UserInputBackend=UserInputBackend::system(),Execute={},Schedule={},std::function<uint64_t()> now={},Execute observations={});
  ~UserInputService();
  bool start();
  UserInputSetupStatus setup_status()const;
  // Private diagnostic metadata only; a healthy pump never grants hardware calibration or mutation.
  bool listener_health_ready()const;
  UserInputDiagnostic diagnostic()const;
  bool setup_start();
  void setup_reset();
  // Metadata/enqueue only: safe from Dispatcher authority. Every accepted phase gets a new ticket.
  void session_changed(std::optional<ServerSession>);
  UserInputReadiness readiness(const ServerSession&)const;
  bool foreground_ready(const ServerSession&)const;
  JsonObject features()const;
  void close()noexcept;
 private:
  struct State;
  std::shared_ptr<State> state_;
};
size_t run_user_input_tests();
}
