#include "user_input.h"
#include "privileged_self_test.h"
#include <algorithm>
#include <deque>
#include <map>
#include <stdexcept>
#include <string>

namespace vector::computer {
namespace {
struct TestFailure { const char* label; };
void check(bool value,const char* label){if(!value)throw TestFailure{label};}
constexpr uint64_t private_marker=0x1234567800000001ULL;
struct WorkQueue {
  std::deque<UserInputService::Task> jobs;
  void run(){for(size_t i=0;!jobs.empty();++i){check(i<1024,"user-input.synthetic-queue-quiesces");auto body=std::move(jobs.front());jobs.pop_front();body();}}
};
struct TimerQueue {
  struct Entry{uint64_t at;UserInputService::Task body;};
  uint64_t& now;uint64_t sequence=0;std::map<uint64_t,Entry> jobs;std::vector<UserInputService::Task> history;
  UserInputService::Cancel add(uint32_t ms,UserInputService::Task body){const auto id=++sequence;history.push_back(body);jobs.emplace(id,Entry{now+ms,std::move(body)});return [this,id]{jobs.erase(id);};}
  std::optional<uint64_t> next()const{std::optional<uint64_t> value;for(const auto& pair:jobs)if(!value || pair.second.at<*value)value=pair.second.at;return value;}
  void run(){for(size_t i=0;i<1024;++i){auto first=jobs.end();for(auto item=jobs.begin();item!=jobs.end();++item)if(item->second.at<=now && (first==jobs.end() || item->second.at<first->second.at))first=item;
    if(first==jobs.end())return;auto body=std::move(first->second.body);jobs.erase(first);body();}throw TestFailure{"user-input.synthetic-timers-quiesce"};}
};
struct Fixture {
  uint64_t now=1000;ServerSession session;UserInputListenerStatus listener{true,true,true,1,1};WindowsSurfaceState environment=WindowsSurfaceState::ready;
  bool start_ok=true,probe_ok=true,backend_closed=false,inline_events=false,no_window=false;uint64_t environment_age=0;UserInputLoss moved=UserInputLoss::none;
  size_t starts=0,closes=0,samples=0,wakes=0;
  std::function<void(UserInputSample)> receiver;std::function<void(UserInputHealthReceipt)> health_receiver;
  WorkQueue events,observations;TimerQueue timers{now};std::vector<UserInputHealthChallenge> probes;
  struct Physical{JsonObject document;ServerSession session;bool takeover,locally_halted;};
  struct Stop{std::wstring by;ServerSession session;bool locally_halted;};
  struct Detection{bool alive;std::wstring reason;ServerSession session;std::wstring detail;};
  std::vector<Physical> physical;std::vector<Stop> stops;std::vector<Detection> detection;
  std::unique_ptr<UserInputService> service;
  explicit Fixture(bool begin=true){
    session.id=L"raw-input-test";session.run_epoch=10;session.observation_epoch=11;session.revision=1;
    session.mode=L"foreground";session.esc_stops=true;session.stop_chord=L"Control+Alt+Shift+Escape";
    UserInputBackend backend;
    backend.start=[this](auto callback,auto health){++starts;receiver=std::move(callback);health_receiver=std::move(health);return start_ok;};
    backend.status=[this]{return listener;};
    backend.environment=[this]{++samples;return UserInputEnvironment{environment,now>=environment_age?now-environment_age:0,listener.context_generation,no_window,moved};};
    backend.health=[this](const UserInputHealthChallenge& request){probes.push_back(request);return probe_ok;};
    backend.close=[this]{if(!backend_closed){backend_closed=true;++closes;}};
    UserInputCallbacks callbacks;
    callbacks.physical=[this](const auto& document,const auto& authority,bool takeover){physical.push_back({document,authority,takeover,!service->foreground_ready(authority)});return true;};
    callbacks.stop=[this](auto by,const auto& authority){stops.push_back({std::wstring(by),authority,!service->foreground_ready(authority)});return true;};
    callbacks.detection=[this](bool alive,auto reason,const auto& authority,auto detail){detection.push_back({alive,std::wstring(reason),authority,std::wstring(detail)});return true;};
    callbacks.readiness_changed=[this](const auto&){++wakes;};
    service=std::make_unique<UserInputService>(private_marker,std::move(callbacks),std::move(backend),
      [this](auto body){if(inline_events)body();else events.jobs.push_back(std::move(body));},[this](auto ms,auto body){return timers.add(ms,std::move(body));},[this]{return now;},
      [this](auto body){observations.jobs.push_back(std::move(body));});
    if(begin){check(service->start(),"user-input.synthetic-listener-start");drain();calibrate();probes.clear();service->session_changed(session);advance(100);}
  }
  void drain(){observations.run();events.run();}
  void advance(uint64_t ms,bool observe=true,bool deliver=true){const auto target=now+ms;
    for(size_t i=0;;++i){check(i<4096,"user-input.synthetic-clock-bounded");const auto at=timers.next();if(!at || *at>target)break;now=*at;timers.run();if(observe)observations.run();if(deliver)events.run();}
    now=target;if(observe)observations.run();if(deliver)events.run();
  }
  UserInputSample sample(UserInputKind kind=UserInputKind::pointer,UserInputOrigin source=UserInputOrigin::hardware){
    UserInputSample value;value.kind=kind;value.origin=source;value.listener_generation=listener.generation;value.context_generation=listener.context_generation;value.observed_at_ms=now;value.motion_only=kind==UserInputKind::pointer;return value;
  }
  void emit(UserInputSample value,bool deliver=true){check(static_cast<bool>(receiver),"user-input.synthetic-receiver-installed");receiver(std::move(value));if(deliver)events.run();}
  UserInputHealthReceipt receipt(const UserInputHealthChallenge& request)const{return {request,{environment,now>=environment_age?now-environment_age:0,listener.context_generation},now,true};}
  void ack(std::optional<UserInputHealthChallenge> request={},bool deliver=true){check(!probes.empty(),"user-input.health-actually-requested");health_receiver(receipt(request.value_or(probes.back())));if(deliver)events.run();}
  void key(WORD key,UserInputModifier modifier=UserInputModifier::none,UserInputOrigin source=UserInputOrigin::hardware,bool down=true){auto value=sample(down?UserInputKind::key_down:UserInputKind::key_up,source);value.virtual_key=key;value.modifier=modifier;emit(std::move(value));}
  void point(int64_t x,int64_t y,uintptr_t monitor=1,double dpi=2,UserInputOrigin source=UserInputOrigin::hardware){auto value=sample(UserInputKind::pointer,source);value.cursor=UserInputCursor{x,y,monitor,dpi};emit(std::move(value));}
  void calibrate(){check(service->setup_start(),"user-input.explicit-trusted-setup-start");advance(100);ack();point(0,0);point(2,0);key(VK_LSHIFT,UserInputModifier::shift_left);key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::hardware,false);
    const auto status=service->setup_status();check(status.state==UserInputSetupState::ready && status.mouse && status.keyboard,"user-input.actual-two-class-gesture-and-typed-health-calibrate");}
  void ready(){ack();point(0,0,1,2,UserInputOrigin::injected);check(service->foreground_ready(session),"user-input.calibration-and-exact-session-health-required");}
  std::wstring lost()const{const auto fields=user_input_setup_fields(service->setup_status(),true);return fields.HasKey(L"lost")?std::wstring(fields.GetNamedString(L"lost")):L"";}
  bool failed(std::wstring_view reason)const{return std::any_of(detection.begin(),detection.end(),[&](const auto& value){return !value.alive && value.reason==reason;});}
};}

size_t run_user_input_tests(){
  size_t groups=0;std::vector<const char*> failures;
  const auto test=[&](const auto& body){++groups;try{body();}catch(const TestFailure& failure){failures.push_back(failure.label);}catch(...){failures.push_back("user-input.unexpected-exception");}};
  test([]{
    check(parse_user_input_chord(L"Control+Alt+Shift+Escape")==UserInputChord{VK_ESCAPE,7} && parse_user_input_chord(L"Ctrl+Shift+X")==UserInputChord{'X',5} &&
      parse_user_input_chord(L"Ctrl+Alt+Plus")==UserInputChord{VK_OEM_PLUS,3} && parse_user_input_chord(L"Control+Shift+-")==UserInputChord{VK_OEM_MINUS,5},"user-input.stop-chord-canonical-virtual-keys");
    for(const auto chord:{L"Escape",L"Shift+X",L"Ctrl+X",L"Control+Control+Shift+X",L"Win+Shift+X",L"Ctrl+Alt+Delete",L"Ctrl+Alt+Left",L"Alt+Shift+Tab",L"Ctrl+Shift+Escape",L"Ctrl+Alt+Unknown",L"Ctrl++Shift+X",L"Ctrl+Shift+é"})
      check(!parse_user_input_chord(chord),"user-input.stop-chord-refuses-ambiguous-or-reserved-config");
  });
  test([]{INPUT_MESSAGE_SOURCE source{};source.deviceType=IMDT_KEYBOARD;source.originId=IMO_HARDWARE;
    check(classify_user_input_origin(source,true,RIM_TYPEKEYBOARD)==UserInputOrigin::hardware && classify_user_input_origin(source,false,RIM_TYPEKEYBOARD)==UserInputOrigin::unknown &&
      classify_user_input_origin(source,true,RIM_TYPEMOUSE)==UserInputOrigin::unknown,"user-input-actual-native-origin-requires-current-known-matching-message-source");
    source.originId=IMO_INJECTED;check(classify_user_input_origin(source,true,RIM_TYPEKEYBOARD)==UserInputOrigin::injected,"user-input-native-sendinput-origin-is-distinguished");
    source.deviceType=IMDT_TOUCHPAD;source.originId=IMO_HARDWARE;check(classify_user_input_origin(source,true,RIM_TYPEMOUSE)==UserInputOrigin::hardware,"user-input-touchpad-origin-does-not-depend-on-nonnull-device-handle");
    source.originId=IMO_SYSTEM;check(classify_user_input_origin(source,true,RIM_TYPEMOUSE)==UserInputOrigin::unknown,"user-input-system-source-is-not-invented-physical-input");});
  test([]{Fixture f(false);check(f.starts==0 && f.samples==0 && f.probes.empty() && !f.service->features().GetNamedBoolean(L"userInput.detect"),"user-input.constructor-is-inert");f.service->close();check(f.closes==1,"user-input.inert-close-is-bounded-and-idempotent");});
  test([]{Fixture f(false);f.start_ok=false;check(!f.service->start() && !f.service->start() && f.starts==1 && !f.service->features().GetNamedBoolean(L"stop.chord"),"user-input.failed-start-never-replaces-listener");});
  test([]{Fixture f(false);f.start_ok=false;f.listener.failure=UserInputFailure::native_register;check(!f.service->start(),"user-input.diagnostic-fixture-start-refused");const auto diagnostic=f.service->diagnostic();
    check(diagnostic.start_attempted && !diagnostic.start_succeeded && diagnostic.failure==UserInputFailure::native_register && diagnostic.listener.alive,"user-input.failed-start-keeps-diagnostic-snapshot-only");
    check(!f.service->setup_start() && !f.service->features().GetNamedBoolean(L"userInput.detect") && !f.service->foreground_ready(f.session),"user-input.healthy-failed-backend-snapshot-never-enters-authoritative-listener");});
  test([]{for(size_t index=1;index<static_cast<size_t>(UserInputFailure::count);++index){const auto stage=user_input_failure_stage(static_cast<UserInputFailure>(index));
      check(!stage.empty() && std::find(windows_privileged_stages.begin(),windows_privileged_stages.end(),stage)!=windows_privileged_stages.end(),"user-input.every-closed-failure-stage-is-whitelisted");}
    check(user_input_failure_stage(UserInputFailure::none).empty() && user_input_failure_stage(static_cast<UserInputFailure>(-1)).empty() && user_input_failure_stage(UserInputFailure::count).empty(),"user-input.unknown-diagnostics-never-invent-stage-text");});
  test([]{constexpr DWORD expected=RIDEV_INPUTSINK|RIDEV_DEVNOTIFY;const UserInputRouteReadback exact{true,false,true,true,true,true,expected,expected};
    check(user_input_route_failure(exact)==UserInputFailure::none,"user-input.route-readback-exact-configuration-alone-is-owned");
    constexpr std::array failures{UserInputFailure::native_readback_query,UserInputFailure::native_readback_mouse_missing,UserInputFailure::native_readback_keyboard_missing,
      UserInputFailure::native_readback_mouse_target,UserInputFailure::native_readback_keyboard_target,UserInputFailure::native_readback_devnotify_both,
      UserInputFailure::native_readback_devnotify_mouse,UserInputFailure::native_readback_devnotify_keyboard,UserInputFailure::native_readback_mouse_flags,
      UserInputFailure::native_readback_keyboard_flags,UserInputFailure::native_readback_closed};
    for(size_t index=0;index<failures.size();++index){auto value=exact;switch(index){case 0:value.query_ok=false;break;case 1:value.mouse_present=false;break;case 2:value.keyboard_present=false;break;
      case 3:value.mouse_target=false;break;case 4:value.keyboard_target=false;break;case 5:value.mouse_flags=RIDEV_INPUTSINK;value.keyboard_flags=RIDEV_INPUTSINK;break;
      case 6:value.mouse_flags=RIDEV_INPUTSINK;break;case 7:value.keyboard_flags=RIDEV_INPUTSINK;break;case 8:value.mouse_flags|=RIDEV_NOLEGACY;break;
      case 9:value.keyboard_flags|=RIDEV_EXINPUTSINK;break;case 10:value.closed=true;break;default:break;}
      check(user_input_route_failure(value)==failures[index],"user-input.route-readback-closed-diagnostics-preserve-every-refusal");}
    auto mixed=exact;mixed.mouse_flags=RIDEV_INPUTSINK;mixed.keyboard_flags|=RIDEV_NOLEGACY;check(user_input_route_failure(mixed)==UserInputFailure::native_readback_mouse_flags,"user-input.devnotify-only-diagnostic-never-hides-other-route-flags");
    mixed=exact;mixed.mouse_flags=RIDEV_INPUTSINK;mixed.mouse_target=false;check(user_input_route_failure(mixed)==UserInputFailure::native_readback_mouse_target,"user-input.devnotify-only-diagnostic-requires-exact-targets");});
  test([]{constexpr DWORD flags=RIDEV_INPUTSINK|RIDEV_DEVNOTIFY;const auto target=reinterpret_cast<HWND>(uintptr_t{100});const auto other=reinterpret_cast<HWND>(uintptr_t{101});
    const std::array<RAWINPUTDEVICE,2> requested{{{0x01,0x02,flags,target},{0x01,0x06,flags,target}}};UserInputRouteWriteWitness witness;
    const UserInputRouteReadback exact{true,false,true,true,true,true,flags,flags};
    check(!witness.current(1,target) && user_input_route_failure(exact,&witness,1,target)==UserInputFailure::native_status,"user-input.no-successful-write-witness-cannot-adopt-even-exact-readback");
    check(witness.publish(1,target,requested) && witness.current(1,target),"user-input.actual-request-shape-can-publish-one-bound-write-witness");
    check(user_input_route_failure(exact,&witness,2,target)==UserInputFailure::native_status && user_input_route_failure(exact,&witness,1,other)==UserInputFailure::native_status,"user-input.old-generation-or-other-hwnd-write-witness-never-owns-routes");
    for(unsigned variant=0;variant<4;++variant){auto value=exact;if(variant&1U)value.mouse_flags=RIDEV_INPUTSINK;if(variant&2U)value.keyboard_flags=RIDEV_INPUTSINK;
      check(user_input_route_failure(value,&witness,1,target)==UserInputFailure::none,"user-input.current-exact-write-witness-allows-only-devnotify-canonical-variants");
      if(variant)check(user_input_route_failure(value)!=UserInputFailure::none,"user-input.default-readback-classification-remains-strict-without-write-witness");}
    for(unsigned bit=0;bit<32;++bit){const DWORD extra=DWORD{1}<<bit;if(extra&(RIDEV_INPUTSINK|RIDEV_DEVNOTIFY))continue;for(const bool mouse:{false,true}){auto value=exact;if(mouse)value.mouse_flags|=extra;else value.keyboard_flags|=extra;
      check(user_input_route_failure(value,&witness,1,target)!=UserInputFailure::none,"user-input.write-witness-never-masks-any-other-returned-flag");}}
    for(const DWORD missing:{DWORD{0},DWORD{RIDEV_DEVNOTIFY}}){auto value=exact;value.mouse_flags=missing;check(user_input_route_failure(value,&witness,1,target)!=UserInputFailure::none,"user-input.write-witness-still-requires-inputsink");}
    auto invalid=exact;invalid.mouse_present=false;check(user_input_route_failure(invalid,&witness,1,target)==UserInputFailure::native_readback_mouse_missing,"user-input.write-witness-never-supplies-missing-class");invalid=exact;invalid.keyboard_target=false;check(user_input_route_failure(invalid,&witness,1,target)==UserInputFailure::native_readback_keyboard_target,"user-input.write-witness-never-adopts-another-target");});
  test([]{constexpr DWORD flags=RIDEV_INPUTSINK|RIDEV_DEVNOTIFY;const auto target=reinterpret_cast<HWND>(uintptr_t{100});const auto other=reinterpret_cast<HWND>(uintptr_t{101});
    const std::array<RAWINPUTDEVICE,2> exact{{{0x01,0x02,flags,target},{0x01,0x06,flags,target}}};
    for(unsigned variant=0;variant<10;++variant){auto requested=exact;uint64_t generation=1;auto hwnd=target;switch(variant){case 0:generation=0;break;case 1:hwnd=nullptr;break;case 2:requested[0].usUsagePage=2;break;case 3:requested[1].usUsage=2;break;
      case 4:requested[0].hwndTarget=other;break;case 5:requested[1].hwndTarget=other;break;case 6:requested[0].dwFlags=RIDEV_INPUTSINK;break;case 7:requested[1].dwFlags=RIDEV_INPUTSINK;break;case 8:requested[0].dwFlags|=RIDEV_NOLEGACY;break;case 9:requested[1].dwFlags|=RIDEV_EXINPUTSINK;break;default:break;}
      UserInputRouteWriteWitness witness;check(!witness.publish(generation,hwnd,requested) && !witness.current(1,target) && !witness.publish(1,target,exact),"user-input.incomplete-or-altered-registration-request-cannot-publish-or-revive-write-witness");}
    UserInputRouteWriteWitness early;early.retire();check(!early.publish(1,target,exact) && !early.current(1,target),"user-input.close-before-late-write-completion-permanently-retires-witness");
    UserInputRouteWriteWitness retired;check(retired.publish(1,target,exact),"user-input.witness-fixture-publishes");retired.retire();auto replacement=exact;for(auto& device:replacement)device.hwndTarget=other;
    check(!retired.current(1,target) && !retired.publish(1,target,exact) && !retired.publish(2,other,replacement),"user-input.removal-failure-or-close-never-republishes-retired-write-witness");});
  test([]{Fixture f(false);check(f.service->start(),"user-input.listener-installs");f.drain();check(f.service->setup_status().state==UserInputSetupState::needs_calibration && !f.service->listener_health_ready() && f.probes.empty(),"user-input.registration-and-pump-alone-never-arm-setup");f.service->session_changed(f.session);f.advance(100);check(!f.service->foreground_ready(f.session) && f.probes.empty(),"user-input.accepted-session-cannot-auto-calibrate-or-inject-probe");});
  test([]{Fixture f(false);check(f.service->start() && f.service->setup_start(),"user-input.setup-explicit-arm");f.advance(200);f.ack();check(f.service->listener_health_ready() && f.service->setup_status().state==UserInputSetupState::calibrating && !f.service->setup_status().mouse && !f.service->setup_status().keyboard && !f.service->foreground_ready(f.session),"user-input.real-typed-health-is-independent-of-hardware-calibration");});
  test([]{Fixture f(false);check(f.service->start() && f.service->setup_start(),"user-input.setup-arm");f.advance(200);f.ack();f.point(0,0);f.point(2,0);f.key(VK_LSHIFT,UserInputModifier::shift_left);check(f.service->setup_status().mouse && !f.service->setup_status().keyboard,"user-input.shift-down-is-not-complete-keyboard-calibration");f.key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::hardware,false);check(f.service->setup_status().state==UserInputSetupState::ready && !f.service->foreground_ready(f.session),"user-input.setup-never-creates-or-resumes-agent-session");});
  test([]{Fixture f(false);check(f.service->start() && f.service->setup_start(),"user-input.setup-arm");f.advance(200);f.point(0,0);f.point(2,0);f.key(VK_LSHIFT,UserInputModifier::shift_left);f.key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::hardware,false);f.key(VK_LSHIFT,UserInputModifier::shift_left);f.ack();f.key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::hardware,false);check(!f.service->setup_status().mouse && !f.service->setup_status().keyboard && f.service->setup_status().state==UserInputSetupState::calibrating,"user-input.pre-health-gestures-and-cross-ack-shift-pair-never-calibrate");f.point(2,0);check(!f.service->setup_status().mouse,"user-input.pre-health-position-is-not-a-post-health-baseline");f.point(4,0);f.key(VK_LSHIFT,UserInputModifier::shift_left);f.key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::hardware,false);check(f.service->setup_status().state==UserInputSetupState::ready,"user-input.calibration-requires-fresh-gestures-after-actual-setup-health");});
  test([]{Fixture f(false);check(f.service->start() && f.service->setup_start(),"user-input.setup-arm");f.advance(200);f.ack();f.point(0,0);f.point(0,0);f.key('A');f.key('A',UserInputModifier::none,UserInputOrigin::hardware,false);check(!f.service->setup_status().mouse && !f.service->setup_status().keyboard,"user-input.zero-motion-and-ordinary-keys-do-not-calibrate");f.point(2,0,1,2,UserInputOrigin::injected);f.key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::injected);f.key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::injected,false);check(!f.service->setup_status().mouse && !f.service->setup_status().keyboard,"user-input.injected-markers-never-calibrate");});
  test([]{Fixture f(false);check(f.service->start() && f.service->setup_start(),"user-input.setup-arm");f.advance(200);f.ack();f.key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::hardware,false);check(!f.service->setup_status().keyboard,"user-input.unpaired-shift-up-never-calibrates");f.key(VK_LSHIFT,UserInputModifier::shift_left);f.key(VK_RSHIFT,UserInputModifier::shift_right,UserInputOrigin::hardware,false);check(!f.service->setup_status().keyboard,"user-input.other-side-shift-up-never-completes-gesture");f.key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::hardware,false);check(f.service->setup_status().keyboard,"user-input.same-side-shift-down-up-completes-gesture");});
  test([]{Fixture f;check(f.service->readiness(f.session)==UserInputReadiness::pending && f.probes.size()==1 && f.detection.empty(),"user-input.new-session-needs-its-own-health-after-calibration");const auto& q=f.probes[0];check(q.listener_generation==1 && q.context_generation==1 && q.scope_ticket && q.run_epoch==10 && q.observation_epoch==11 && q.revision==1 && q.sequence && q.deadline_ms-q.sent_at_ms==500,"user-input.health-binds-full-scope-and-original-absolute-deadline");f.ready();check(f.detection.size()==1 && f.detection[0].alive && f.wakes==1,"user-input.only-current-session-health-publishes-alive");});
  test([]{Fixture f;for(int field=0;field<9;++field){auto altered=f.probes.back();if(field==0)++altered.listener_generation;if(field==1)++altered.context_generation;if(field==2)++altered.scope_ticket;if(field==3)++altered.run_epoch;if(field==4)++altered.observation_epoch;if(field==5)++altered.revision;if(field==6)++altered.sequence;if(field==7)++altered.sent_at_ms;if(field==8)++altered.deadline_ms;f.ack(altered);check(!f.service->foreground_ready(f.session),"user-input.each-health-identity-field-is-required");}f.ready();check(f.service->foreground_ready(f.session),"user-input.stale-health-does-not-poison-matching-current-request");});
  test([]{Fixture f;auto value=f.sample(UserInputKind::pointer,UserInputOrigin::injected);value.extra_information=static_cast<uint32_t>(f.probes.back().sequence);value.cursor=UserInputCursor{0,0,1,2};f.emit(value);check(f.service->readiness(f.session)==UserInputReadiness::pending,"user-input.raw-injected-input-never-acknowledges-metadata-health");});
  test([]{Fixture f;f.advance(499);check(!f.failed(L"probe_missing"),"user-input.health-gets-original500ms");f.advance(1);check(f.failed(L"probe_missing") && f.service->setup_status().state==UserInputSetupState::unavailable,"user-input.missing-health-invalidates-calibration-at500ms");f.ack();check(!f.service->foreground_ready(f.session),"user-input.late-health-cannot-resurrect-failed-scope");});
  test([]{Fixture f;f.ready();f.advance(1999);check(f.probes.size()==1,"user-input.no-extra-health-before2s");f.advance(1);check(f.probes.size()==2 && f.probes[0].sequence<f.probes[1].sequence && f.service->foreground_ready(f.session),"user-input.health-cadence-and-existing-valid-pulse");f.ack();check(f.service->foreground_ready(f.session),"user-input.current-typed-health-renews-idle-listener");});
  test([]{for(int field=0;field<4;++field){Fixture f;auto value=f.receipt(f.probes.back());if(field==0)value.healthy=false;if(field==1)value.environment.state=WindowsSurfaceState::unavailable;if(field==2)value.observed_at_ms=f.now+1;if(field==3)value.environment.context_generation++;f.health_receiver(value);f.events.run();check(!f.service->foreground_ready(f.session) && f.service->setup_status().state==UserInputSetupState::unavailable,"user-input.malformed-current-health-invalidates-before-publication");f.ack();check(!f.service->foreground_ready(f.session),"user-input.correct-later-health-does-not-retry-failed-scope");}});
  test([]{Fixture f;const auto old=f.probes.back();++f.session.observation_epoch;f.service->session_changed(f.session);f.advance(100);f.ack(old);check(!f.service->foreground_ready(f.session),"user-input.old-phase-health-never-renews-new-phase");f.ready();});
  test([]{Fixture f;const auto old=f.session;f.ready();++f.session.run_epoch;f.service->session_changed(f.session);check(!f.service->foreground_ready(old) && !f.service->foreground_ready(f.session),"user-input.new-run-retires-old-health");f.advance(100);f.ready();check(!f.service->foreground_ready(old),"user-input.fresh-run-cannot-authorize-old-run");});
  test([]{Fixture f;f.ready();f.inline_events=true;const auto notices=f.detection.size(),samples=f.samples,probes=f.probes.size(),timers=f.timers.history.size();check(f.service->setup_start(),"user-input.trusted-recalibration-arm");f.service->setup_reset();check(!f.service->foreground_ready(f.session) && f.detection.size()==notices && f.samples==samples && f.probes.size()==probes && f.timers.history.size()==timers,"user-input.setup-start-reset-status-are-metadata-only-even-with-inline-executor");check(f.service->setup_status().state==UserInputSetupState::needs_calibration,"user-input.reset-never-auto-arms-or-resumes");f.advance(100);check(f.failed(L"probe_missing"),"user-input.setup-revocation-notice-is-deferred-outside-authority");});
  // HF-5: an uncalibrated session scope (the isolated self-test before row 16) has exactly one possible verdict.
  test([]{Fixture f(false);check(f.service->start(),"user-input.listener-start");f.drain();f.service->session_changed(f.session);f.advance(1000);
    check(f.detection.empty() && f.probes.empty() && f.service->readiness(f.session)==UserInputReadiness::unavailable,"user-input.uncalibrated-scope-publishes-nothing-without-a-trigger");
    f.environment=WindowsSurfaceState::unavailable;f.advance(100);
    check(f.detection.size()==1 && !f.detection[0].alive && f.detection[0].reason==L"probe_missing" && f.detection[0].session.run_epoch==f.session.run_epoch && f.detection[0].session.observation_epoch==f.session.observation_epoch,"user-input.uncalibrated-scope-environment-trigger-publishes-one-unavailable-verdict");
    f.advance(1000);check(f.detection.size()==1,"user-input.uncalibrated-scope-repeated-trigger-is-not-republished");});
  test([]{Fixture f(false);check(f.service->start(),"user-input.listener-start");f.drain();f.service->session_changed(f.session);f.advance(100);
    f.service->setup_reset();check(f.detection.empty(),"user-input.uncalibrated-reset-defers-its-verdict");
    f.advance(100);check(f.detection.size()==1 && !f.detection[0].alive && f.detection[0].reason==L"probe_missing" && f.detection[0].session.run_epoch==f.session.run_epoch && f.detection[0].session.observation_epoch==f.session.observation_epoch,"user-input.uncalibrated-reset-publishes-one-unavailable-verdict-at-next-tick");
    f.advance(1000);check(f.detection.size()==1 && f.probes.empty() && f.service->setup_status().state==UserInputSetupState::needs_calibration && !f.service->foreground_ready(f.session),"user-input.uncalibrated-reset-verdict-is-single-and-arms-nothing");});
  test([]{Fixture f(false);check(f.service->start(),"user-input.listener-start");f.drain();f.service->session_changed(f.session);f.advance(100);
    f.service->setup_reset();++f.session.observation_epoch;f.service->session_changed(f.session);f.advance(1000);
    check(f.detection.empty(),"user-input.replaced-scope-drops-the-deferred-reset-verdict");});
  test([]{Fixture f;const auto old=f.probes.back();f.service->setup_start();f.advance(100);check(f.probes.back().scope_ticket!=old.scope_ticket && f.probes.back().run_epoch==0,"user-input.setup-health-has-separate-private-scope");f.ack(old);check(!f.service->listener_health_ready(),"user-input.agent-health-cannot-satisfy-setup-scope");f.ack();check(f.service->listener_health_ready() && !f.service->foreground_ready(f.session),"user-input.setup-health-never-revives-old-session");});
  test([]{Fixture f;f.ready();check(f.service->setup_start(),"user-input.explicit-setup-before-paused-phase");f.advance(100);const auto setup=f.probes.back();const auto count=f.probes.size();
    f.session.paused=true;++f.session.observation_epoch;f.service->session_changed(f.session);f.advance(100);f.ack(setup);
    check(f.probes.size()==count && f.service->listener_health_ready() && f.service->setup_status().state==UserInputSetupState::calibrating && !f.service->foreground_ready(f.session),"user-input.paused-phase-update-preserves-exact-private-setup-health");
    f.point(0,0);f.point(2,0);f.key(VK_LSHIFT,UserInputModifier::shift_left);f.key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::hardware,false);
    check(f.service->setup_status().state==UserInputSetupState::ready && !f.service->foreground_ready(f.session),"user-input.preserved-setup-calibrates-without-authorizing-current-paused-phase");
    ++f.session.observation_epoch;f.session.paused=false;f.service->session_changed(f.session);f.advance(100);
    check(f.probes.back().scope_ticket!=setup.scope_ticket && f.probes.back().observation_epoch==f.session.observation_epoch && !f.service->foreground_ready(f.session),"user-input.explicit-resume-still-needs-separate-actual-phase-health");f.ready();});
  test([]{Fixture f;f.ready();const auto old_context=f.listener.context_generation;++f.listener.context_generation;auto value=f.sample(UserInputKind::configuration,UserInputOrigin::unknown);f.emit(value,false);check(!f.service->foreground_ready(f.session) && !f.service->setup_status().mouse && !f.service->setup_status().keyboard,"user-input.higher-context-configuration-revokes-synchronously");f.advance(100);f.calibrate();++f.session.observation_epoch;f.service->session_changed(f.session);f.advance(100);f.ready();auto late=f.sample(UserInputKind::key_down,UserInputOrigin::unknown);late.context_generation=old_context;f.emit(late);check(f.service->foreground_ready(f.session),"user-input.old-context-packet-cannot-poison-calibrated-successor");});
  test([]{Fixture f;f.ready();++f.listener.generation;f.advance(100);check(!f.service->foreground_ready(f.session) && f.failed(L"probe_missing"),"user-input.listener-replacement-invalidates-calibration");++f.session.observation_epoch;f.service->session_changed(f.session);f.advance(100);check(!f.service->foreground_ready(f.session),"user-input.new-session-alone-cannot-recalibrate-replaced-listener");f.calibrate();++f.session.observation_epoch;f.service->session_changed(f.session);f.advance(100);f.ready();});
  test([]{Fixture f;f.emit(f.sample(UserInputKind::key_down,UserInputOrigin::unknown),false);f.ack();f.events.run();check(!f.service->foreground_ready(f.session) && f.failed(L"probe_missing") && std::none_of(f.detection.begin(),f.detection.end(),[](const auto& value){return value.alive;}),"user-input.valid-health-cannot-unpause-after-unknown-input");});
  test([]{Fixture f;f.ready();f.key('A');check(f.physical.size()==1 && f.physical[0].takeover && f.physical[0].locally_halted && !f.service->foreground_ready(f.session),"user-input.hardware-key-halts-locally-before-callback");const auto doc=f.physical[0].document;check(doc.GetNamedString(L"event")==L"user_input" && doc.GetNamedString(L"kind")==L"key" && doc.Size()==2,"user-input.ordinary-key-identity-never-enters-wire");});
  test([]{Fixture f;f.ready();f.key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::injected);f.key(VK_ESCAPE);check(f.stops.size()==1 && f.stops[0].by==L"esc" && f.stops[0].locally_halted,"user-input.injected-modifiers-never-become-hardware-state");});
  test([]{Fixture f;f.ready();f.key(VK_ESCAPE,UserInputModifier::none,UserInputOrigin::injected);check(f.stops.empty() && f.physical.empty() && f.service->foreground_ready(f.session),"user-input.agent-escape-never-triggers-stop");});
  test([]{Fixture f;f.session.esc_stops=false;f.service->session_changed(f.session);f.advance(100);f.ready();f.key(VK_ESCAPE);check(f.stops.empty() && f.physical.size()==1 && f.physical[0].takeover,"user-input.escape-suspension-keeps-takeover");});
  test([]{Fixture f;f.session.paused=true;f.session.esc_stops=false;f.service->session_changed(f.session);f.advance(100);f.ready();f.key(VK_LCONTROL,UserInputModifier::control_left);f.key(VK_LMENU,UserInputModifier::alt_left);f.key(VK_LSHIFT,UserInputModifier::shift_left);f.key(VK_ESCAPE);check(f.stops.size()==1 && f.stops[0].by==L"chord" && f.stops[0].locally_halted,"user-input.stop-chord-active-during-paused-phase");});
  test([]{Fixture f;f.session.paused=true;f.service->session_changed(f.session);f.advance(100);f.ready();f.key(VK_ESCAPE);check(f.stops.empty() && f.physical.size()==1 && !f.physical[0].takeover,"user-input.plain-escape-outside-working-is-not-stop");});
  test([]{Fixture f;f.session.paused=true;f.service->session_changed(f.session);f.advance(100);f.ready();f.key(VK_LCONTROL,UserInputModifier::control_left);f.service->session_changed({});const auto before=f.physical.size();f.key(VK_LCONTROL,UserInputModifier::control_left,UserInputOrigin::hardware,false);check(f.physical.size()==before && f.stops.empty(),"user-input.unscoped-hardware-release-updates-only-listener");++f.session.run_epoch;++f.session.observation_epoch;f.session.paused=false;f.service->session_changed(f.session);f.advance(100);f.ready();f.key(VK_ESCAPE);check(f.stops.size()==1 && f.stops[0].by==L"esc","user-input.real-modifier-release-between-tasks-keeps-escape-correct");});
  test([]{for(const bool foreign_listener:{false,true}){Fixture f;f.session.paused=true;f.service->session_changed(f.session);f.advance(100);f.ready();f.key(VK_LCONTROL,UserInputModifier::control_left);f.service->session_changed({});auto release=f.sample(UserInputKind::key_up,foreign_listener?UserInputOrigin::hardware:UserInputOrigin::injected);release.virtual_key=VK_LCONTROL;release.modifier=UserInputModifier::control_left;if(foreign_listener)--release.listener_generation;f.emit(release);++f.session.run_epoch;++f.session.observation_epoch;f.session.paused=false;f.service->session_changed(f.session);f.advance(100);f.ready();f.key(VK_ESCAPE);check(f.stops.empty() && f.physical.back().takeover,"user-input.injected-or-old-listener-release-cannot-forge-modifier-proof");}});
  test([]{Fixture f;f.ready();f.point(14,0);check(f.physical.empty() && f.service->foreground_ready(f.session),"user-input.7dip-motion-ignored");f.point(30,0);check(f.physical.size()==1 && f.physical[0].document.GetNamedNumber(L"dx")==8 && f.physical[0].takeover,"user-input.8dip-motion-pauses-with-observed-distance");});
  test([]{Fixture f;f.ready();for(const auto x:{4,8,12,14})f.point(x,0);check(f.physical.empty() && f.service->foreground_ready(f.session),"user-input.slow-motion-below-8dip-ignored");f.point(16,0);check(f.physical.size()==1 && f.physical[0].document.GetNamedNumber(L"dx")==8 && f.physical[0].takeover,"user-input.slow-motion-adds-up-to-takeover");});
  test([]{Fixture f;f.ready();for(int i=0;i<20;++i)f.point(i%2?6:-6,0);check(f.physical.empty() && f.service->foreground_ready(f.session),"user-input.trembling-in-place-never-adds-up");});
  test([]{Fixture f;f.ready();f.point(14,0);f.point(1000,0,1,2,UserInputOrigin::injected);f.point(1012,0);check(f.physical.empty(),"user-input.own-motion-restarts-the-measure");f.point(1016,0);check(f.physical.size()==1 && f.physical[0].takeover,"user-input.measure-continues-from-own-motion");});
  test([]{Fixture f;f.session.paused=true;f.service->session_changed(f.session);f.advance(100);f.ready();for(const auto x:{6,12,18,24})f.point(x,0);check(f.physical.size()==4 && std::none_of(f.physical.begin(),f.physical.end(),[](const auto& value){return value.takeover || value.document.GetNamedNumber(L"dx")!=3;}),"user-input.paused-motion-is-measured-step-by-step");});
  test([]{Fixture f;f.ready();f.point(1000,0,1,2,UserInputOrigin::injected);f.point(1014,0);check(f.physical.empty() && f.service->foreground_ready(f.session),"user-input.own-motion-rebases-without-takeover-or-health-proof");});
  test([]{Fixture f;f.ready();f.point(1,1,2,1.5);check(f.physical.size()==1 && f.physical[0].takeover && !f.physical[0].document.HasKey(L"dx"),"user-input.monitor-transition-never-guesses-logical-distance");});
  test([]{for(const auto kind:{UserInputKind::click,UserInputKind::scroll}){Fixture f;f.ready();f.emit(f.sample(kind));check(f.physical.size()==1 && f.physical[0].takeover && f.physical[0].locally_halted,"user-input.button-and-wheel-takeover-remain-immediate");}});
  test([]{for(const auto state:{WindowsSurfaceState::elevated,WindowsSurfaceState::secure_desktop,WindowsSurfaceState::unavailable}){Fixture f(false);f.environment=state;check(f.service->start(),"user-input.listener-does-not-bypass-desktop-policy");f.drain();f.service->session_changed(f.session);f.advance(100);check(f.probes.empty() && !f.service->foreground_ready(f.session) && f.failed(state==WindowsSurfaceState::elevated?L"elevated_foreground":state==WindowsSurfaceState::secure_desktop?L"secure_desktop":L"probe_missing"),"user-input.nonready-desktop-no-health-or-mutation");}});
  test([]{Fixture f(false);f.environment=WindowsSurfaceState::secure_desktop;check(f.service->start(),"user-input.listener-start-before-initial-observation");f.service->session_changed(f.session);
    check(f.probes.empty() && !f.service->foreground_ready(f.session),"user-input.initial-observation-phase-race-never-admits-mutation");f.advance(100);
    check(f.probes.empty() && !f.service->foreground_ready(f.session) && f.detection.empty(),"user-input.retired-initial-observation-never-issues-health-or-publishes");f.advance(100);
    check(f.probes.empty() && !f.service->foreground_ready(f.session) && f.failed(L"secure_desktop"),"user-input.current-phase-observation-refuses-by-next-tick-without-health");});
  test([]{Fixture f;f.ready();f.environment_age=500;f.advance(100);check(!f.service->foreground_ready(f.session) && f.failed(L"probe_missing"),"user-input.environment-proof-must-be-fresh");});
  test([]{Fixture f;f.ready();f.advance(500,false,true);check(!f.service->foreground_ready(f.session) && f.failed(L"probe_missing"),"user-input.independent-timer-detects-stalled-environment-worker");});
  test([]{Fixture f;f.ack({},false);++f.session.observation_epoch;f.service->session_changed(f.session);f.events.run();check(f.detection.empty() && f.wakes==0,"user-input.queued-old-health-notice-cannot-publish-new-phase");});
  test([]{Fixture f;f.ack({},false);f.environment=WindowsSurfaceState::secure_desktop;f.advance(100,true,false);f.events.run();check(std::none_of(f.detection.begin(),f.detection.end(),[](const auto& value){return value.alive;}) && f.failed(L"secure_desktop"),"user-input.queued-alive-notice-rechecks-current-facts");});
  test([]{Fixture f;f.ready();f.physical.clear();auto value=f.sample(UserInputKind::click);f.emit(value,false);++f.session.run_epoch;f.service->session_changed(f.session);f.events.run();check(f.physical.empty(),"user-input.queued-hardware-event-cannot-act-on-replacement-run");});
  test([]{Fixture f;f.ready();const auto callbacks=f.timers.history;f.service->close();f.service->close();f.key('A');for(const auto& callback:callbacks)callback();f.drain();check(f.closes==1 && f.physical.empty() && !f.service->foreground_ready(f.session),"user-input.close-retires-callbacks-timers-listener-once");});
  test([]{Fixture f(false);check(f.service->start(),"user-input.listener-start");f.drain();f.point(0,0);f.point(4,0);f.key(VK_LSHIFT,UserInputModifier::shift_left);f.key(VK_LSHIFT,UserInputModifier::shift_left,UserInputOrigin::hardware,false);check(f.service->setup_start(),"user-input.explicit-setup-after-prearm-input");f.advance(100);f.ack();check(!f.service->setup_status().mouse && !f.service->setup_status().keyboard,"user-input.prearm-gestures-never-satisfy-calibration");});
  test([]{Fixture f(false);check(f.service->start(),"user-input.listener-start");f.drain();check(f.service->setup_start(),"user-input.setup-arm");f.advance(100);f.ack();f.point(0,0);f.point(2,0);f.key(VK_SHIFT,UserInputModifier::shift_right);f.key('A');f.key(VK_SHIFT,UserInputModifier::shift_right,UserInputOrigin::hardware,false);check(!f.service->setup_status().keyboard,"user-input.intervening-ordinary-key-invalidates-shift-gesture-without-history");f.key(VK_SHIFT,UserInputModifier::shift_right);f.key(VK_SHIFT,UserInputModifier::shift_right,UserInputOrigin::hardware,false);check(f.service->setup_status().state==UserInputSetupState::ready,"user-input.generic-native-vk-shift-and-actual-side-pair-calibrate");});
  test([]{Fixture f;f.ready();const auto count=f.wakes;f.ack(f.probes.back());check(f.wakes==count && f.service->foreground_ready(f.session),"user-input.duplicate-health-ack-cannot-publish-or-renew-again");f.probe_ok=false;f.advance(2000);check(!f.service->foreground_ready(f.session) && f.service->setup_status().state==UserInputSetupState::unavailable,"user-input.health-queue-refusal-invalidates-calibration-without-retry");});
  test([]{Fixture f;const auto request=f.probes.back();f.now=request.deadline_ms;f.health_receiver(f.receipt(request));check(!f.service->foreground_ready(f.session) && f.service->setup_status().state==UserInputSetupState::unavailable,"user-input.exact-deadline-ack-is-rejected-even-before-timeout-callback");});
  test([]{
    using Break=std::function<void(Fixture&)>;
    const std::array<std::pair<std::wstring_view,Break>,8> cases{{
      {L"locked_or_prompt",[](Fixture& f){f.environment=WindowsSurfaceState::secure_desktop;f.advance(100);}},
      {L"elevated_app",[](Fixture& f){f.environment=WindowsSurfaceState::elevated;f.advance(100);}},
      {L"no_window",[](Fixture& f){f.environment=WindowsSurfaceState::unavailable;f.no_window=true;f.advance(100);}},
      {L"unknown",[](Fixture& f){f.environment=WindowsSurfaceState::unavailable;f.advance(100);}},
      {L"device_changed",[](Fixture& f){++f.listener.context_generation;auto value=f.sample(UserInputKind::configuration,UserInputOrigin::unknown);value.loss=UserInputLoss::device_changed;f.emit(value);}},
      {L"device_changed",[](Fixture& f){++f.listener.context_generation;f.moved=UserInputLoss::device_changed;f.advance(100);}},
      {L"listener_lost",[](Fixture& f){f.listener.alive=false;f.advance(100);}},
      {L"check_expired",[](Fixture& f){f.advance(500,false,true);}},
    }};
    for(const auto& [name,lose]:cases){Fixture f;f.ready();check(f.lost().empty(),"user-input.a-check-that-counts-reports-no-loss");lose(f);
      check(!f.service->foreground_ready(f.session) && f.service->setup_status().state==UserInputSetupState::unavailable && f.lost()==name,"user-input.lost-check-names-its-cause");
      check(!f.detection.empty() && !f.detection.back().alive && f.detection.back().detail==name,"user-input.lost-check-event-carries-its-cause");
      f.environment=WindowsSurfaceState::elevated;f.listener.alive=true;f.advance(1000);
      check(f.lost()==name && !f.service->foreground_ready(f.session),"user-input.first-cause-stays-and-restores-nothing");
      f.environment=WindowsSurfaceState::ready;f.advance(1000);check(f.lost()==name && !f.service->foreground_ready(f.session),"user-input.known-cause-never-renews-the-check");
      f.no_window=false;f.advance(100);check(f.service->setup_start() && f.lost().empty(),"user-input.new-check-forgets-the-old-cause");}
  });
  test([]{Fixture f;f.ready();f.environment=WindowsSurfaceState::secure_desktop;f.advance(100);check(f.lost()==L"locked_or_prompt","user-input.first-cause-before-the-listener");
    f.environment=WindowsSurfaceState::ready;f.listener.alive=false;f.advance(100);check(f.lost()==L"listener_lost" && !f.service->setup_start(),"user-input.dead-listener-comes-before-the-first-cause");});
  test([]{Fixture f;f.ready();f.service->setup_reset();f.advance(100);check(f.lost().empty() && !f.detection.empty() && !f.detection.back().alive && f.detection.back().detail.empty(),"user-input.a-requested-reset-names-no-loss");});
  test([]{const UserInputSetupStatus status{UserInputSetupState::unavailable,false,false,UserInputLoss::no_window};
    check(user_input_setup_fields(status,false).Size()==3 && user_input_setup_fields(status,true).Size()==4,"user-input.setup-reply-adds-the-loss-only-on-request");});
  if(!failures.empty()){std::string message="user-input.pure-groups-failed";for(const auto label:failures){message+="; ";message+=label;}throw std::runtime_error(message);}
  return groups;
}
}
