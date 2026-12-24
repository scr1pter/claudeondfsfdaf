#include "uia_native.h"
#include <uiautomation.h>
#include <algorithm>
#include <array>
#include <map>
#include <set>
#include <stdexcept>
#include <thread>

namespace vector::computer {
namespace {
void require(bool value, const char* why) { if (!value) throw std::runtime_error(why); }
struct Fixture {
  uint64_t clock = 100;
  WindowsWindow window;
  UiaElement root = std::make_shared<WindowsUiaElement>(1), element = std::make_shared<WindowsUiaElement>(2);
  UiaSecurity state;
  bool member = true, equal = true;
  size_t names = 0, values = 0, roots = 0, focus = 0, points = 0, states = 0, closed = 0;
  std::function<void()> on_security, on_membership;
  WindowsUiaBackend backend;
  Fixture() {
    window.hwnd = reinterpret_cast<HWND>(uintptr_t(10)); window.surface = window.hwnd; window.owner.process.pid = 101;
    window.owner.process.creation_time = 20; window.physical_owner = window.owner; window.bounds = {0, 0, 100, 100}; window.surface_bounds = window.bounds;
    state.pid = 101; state.control_type = 50004; state.role = L"Edit"; state.bounds = WindowsRect{10, 10, 50, 20};
    state.password = false; state.enabled = true; state.focused = true; state.value_pattern = true; state.read_only = false;
    backend.root = [this](const auto&) { ++roots; return root; };
    backend.focused = [this](const auto& actual) { require(actual == root, "uia-native.app-scoped-focus"); ++focus; return element; };
    backend.hit = [this](const auto& actual, POINT point) { require(actual == root && point.x == 15 && point.y == 15, "uia-native.app-scoped-point"); ++points; return element; };
    backend.security = [this](const auto& actual) { require(actual == element, "uia-native.actual-object"); ++states; if (on_security) on_security(); return state; };
    backend.name = [this](const auto&) { ++names; return UiaName{L"private fixture label", true}; };
    backend.value = [this](const auto&) { ++values; return std::optional<std::wstring>(L"private fixture value"); };
    backend.belongs = [this](const auto& actual, const auto& scope) { require(actual == element && scope.hwnd == window.hwnd, "uia-native.actual-window-membership"); if (on_membership) on_membership(); return member; };
    backend.equal = [this](const auto& left, const auto& right) { return equal && left == right; };
    backend.close = [this] { ++closed; };
  }
};
struct PointFixture {
  UiaElement root = std::make_shared<WindowsUiaElement>(1), selected = std::make_shared<WindowsUiaElement>(2), raw = selected, normalized = selected;
  std::map<uint64_t, UiaPointMetadata> facts;
  std::map<uint64_t, UiaElement> parents;
  UiaSecurity security;
  UiaPointBackend backend;
  uint64_t elapsed = 0;
  bool alive = true, equality = true;
  size_t points = 0, normalizations = 0, metadata_reads = 0, parent_reads = 0, security_reads = 0;
  std::function<void(std::string_view)> on;
  void operation(std::string_view name) { if (on) on(name); }
  PointFixture() {
    facts[1] = {101, {1}, WindowsRect{0, 0, 100, 100}}; facts[2] = {101, {2}, WindowsRect{10, 10, 20, 20}}; parents[2] = root;
    security.pid = 101; security.control_type = 50000; security.password = false; security.enabled = true; security.bounds = facts[2].bounds;
    backend.current = [this] { if (!alive || elapsed >= 50) throw Failure{L"no_ui_tree", L"fixture ticket retired"}; };
    backend.point = [this](POINT point) { ++points; require(point.x == 15 && point.y == 15, "uia-native.overlay-actual-point"); operation("point"); return raw; };
    backend.normalize = [this](const UiaElement& value) { ++normalizations; require(value == raw, "uia-native.overlay-normalizes-actual-hit"); operation("normalize"); return normalized; };
    backend.metadata = [this](const UiaElement& value) {
      ++metadata_reads; operation("metadata"); const auto found = facts.find(value->identity);
      if (found == facts.end()) throw Failure{L"no_ui_tree", L"fixture metadata absent"}; return found->second;
    };
    backend.parent = [this](const UiaElement& value) { ++parent_reads; operation("parent"); const auto found = parents.find(value->identity); return found == parents.end() ? UiaElement{} : found->second; };
    backend.equal = [this](const UiaElement& left, const UiaElement& right) { operation("equal"); return equality && left == right; };
    backend.security = [this](const UiaElement& value) { ++security_reads; require(value == normalized, "uia-native.overlay-selected-security-only"); operation("security"); return security; };
  }
  UiaElement resolve() { return resolve_uia_overlay_point(root, POINT{15, 15}, backend); }
  bool member() { return resolve_uia_overlay_membership(root, selected, POINT{15, 15}, backend); }
};
// The same point facts with a tree below root, for the ordinary pointer lookup.
struct HitFixture : PointFixture {
  std::map<uint64_t, UiaElement> elements;
  std::map<uint64_t, UiaSecurity> states;
  std::map<uint64_t, std::vector<UiaElement>> below;
  size_t tree_reads = 0;
  HitFixture() {
    elements[1] = root; elements[2] = selected; states[1] = security; states[1].bounds = facts[1].bounds; states[2] = security; below[1] = {selected};
    backend.security = [this](const UiaElement& value) { ++security_reads; operation("security"); return states.at(value->identity); };
    backend.children = [this](const UiaElement& value, size_t limit) {
      ++tree_reads; operation("children"); UiaChildren result; const auto& all = below[value->identity];
      result.truncated = all.size() > limit; result.elements.assign(all.begin(), all.begin() + static_cast<std::ptrdiff_t>(std::min(limit, all.size()))); return result;
    };
  }
  // A parent of 0 leaves the element outside root.
  void add(uint64_t id, uint64_t parent, WindowsRect bounds) {
    const auto element = std::make_shared<WindowsUiaElement>(id); elements[id] = element; states[id] = security; states[id].bounds = bounds;
    facts[id] = {101, {static_cast<int>(id)}, bounds}; if (!parent) return;
    parents[id] = elements.at(parent); below[parent].push_back(element);
  }
  UiaElement resolve() { return resolve_uia_hit(root, POINT{15, 15}, backend); }
};
// An app that answers too late: its worker is spent, and every later question to that worker is refused.
struct SlowApp {
  struct Worker { Fixture app; bool alive = true, exited = true; size_t actions = 0; };
  uint64_t clock = 1000;
  std::vector<std::shared_ptr<Worker>> workers;
  std::set<std::string> slow;
  bool late_threads = false;
  WindowsUiaBackend uia;
  SlowApp() { uia = recovering_uia_backend([this] { return open(); }, [this] { return clock; }); }
  WindowsUiaBackend open() {
    const auto worker = std::make_shared<Worker>(); workers.push_back(worker); auto real = worker->app.backend; auto backend = real;
    worker->app.window.owner.identity.name = L"Slow\nApp";
    const auto ask = [this, worker = worker.get()](const char* question) {
      if (!worker->alive) throw Failure{L"no_ui_tree", L"fixture worker spent"};
      if (slow.contains(question)) { worker->alive = false; worker->exited = !late_threads; throw Failure{L"no_ui_tree", L"fixture answer late"}; }
    };
    backend.root = [real, ask](const auto& window) { ask("root"); return real.root(window); };
    backend.focused = [real, ask](const auto& root) { ask("focused"); return real.focused(root); };
    backend.security = [real, ask](const auto& element) { ask("security"); return real.security(element); };
    backend.name = [real, ask](const auto& element) { ask("name"); return real.name(element); };
    backend.commit = [this, ask, worker = worker.get()](const auto&, const auto&, auto, const auto&, const auto&) {
      ask("prepare"); ++worker->actions;
      if (slow.contains("error")) throw *uia_commit_failure(UiaCommitStep::issued, true);
      if (slow.contains("act")) { worker->alive = false; throw *uia_commit_failure(UiaCommitStep::issued, false); }
      return true;
    };
    // As in production: a menu scan that runs out of time answers with nothing.
    backend.menu_shortcuts = [ask](const auto&) -> std::optional<std::vector<UiaMenuShortcut>> { try { ask("menus"); } catch (...) { return {}; } return std::vector<UiaMenuShortcut>{}; };
    backend.available = [worker = worker.get()] { return worker->alive; };
    backend.wait_exited = [worker = worker.get()](auto) { return worker->exited; };
    backend.owns = [worker = worker.get()](const auto& element) { return element == worker->app.root || element == worker->app.element; };
    return backend;
  }
  const WindowsWindow& window() const { return workers.front()->app.window; }
  UiaElement step() { uia.begin_step(true); return uia.root(window()); }
  UiaObservation observed(const UiaElement& root) const { return {window(), root, workers.back()->app.element, workers.back()->app.state, clock}; }
  bool commit(const UiaElement& root) { return uia.commit(observed(root), UiaName{L"label", true}, L"Invoke", {}, [] { return true; }); }
};
template<class Body> void refusal_with(std::wstring_view code, std::wstring_view reason, Body body) {
  try { body(); } catch (const Failure& failure) { require(failure.code == code && failure.reason == reason, "uia-native.exact-refusal"); return; }
  throw std::runtime_error("uia-native.missing-exact-refusal");
}
template<class Body> void refusal(Body body) {
  try { body(); } catch (const Failure& failure) { require(failure.code == L"no_ui_tree", "uia-native.fixed-refusal"); return; }
  throw std::runtime_error("uia-native.missing-refusal");
}
// Every phase that the first root lookup's running ticket can report. It is written out again on purpose:
// a phase that is in only one of the two lists fails below.
constexpr std::array first_root_phases{
  WindowsUiaPhase::actor_current, WindowsUiaPhase::actor_current_budget, WindowsUiaPhase::actor_complete,
  WindowsUiaPhase::prepare_desktop, WindowsUiaPhase::prepare_create, WindowsUiaPhase::prepare_interface, WindowsUiaPhase::prepare_connection,
  WindowsUiaPhase::prepare_transaction, WindowsUiaPhase::prepare_walker, WindowsUiaPhase::prepare_cache, WindowsUiaPhase::prepare_scope,
  WindowsUiaPhase::prepare_control, WindowsUiaPhase::prepare_filter, WindowsUiaPhase::prepare_property,
  WindowsUiaPhase::root_availability, WindowsUiaPhase::root_target, WindowsUiaPhase::root_element, WindowsUiaPhase::root_handle,
  WindowsUiaPhase::root_wrap, WindowsUiaPhase::runtime_id, WindowsUiaPhase::runtime_shape, WindowsUiaPhase::runtime_bounds,
  WindowsUiaPhase::runtime_value, WindowsUiaPhase::wrap_limit,
  WindowsUiaPhase::security_cache, WindowsUiaPhase::security_pid, WindowsUiaPhase::security_type, WindowsUiaPhase::security_password,
  WindowsUiaPhase::security_enabled, WindowsUiaPhase::security_focus, WindowsUiaPhase::security_keyboard,
  WindowsUiaPhase::security_value_pattern, WindowsUiaPhase::security_value_pattern_marker, WindowsUiaPhase::security_value_pattern_probe,
  WindowsUiaPhase::security_text_pattern, WindowsUiaPhase::security_text_pattern_marker, WindowsUiaPhase::security_text_pattern_probe,
  WindowsUiaPhase::security_classify, WindowsUiaPhase::security_value_readonly, WindowsUiaPhase::security_text_readonly,
  WindowsUiaPhase::security_bounds, WindowsUiaPhase::security_current, WindowsUiaPhase::root_pid
};
// What the lookups after the root can report beyond that: a start that was only slow, on an actor that has already
// answered, an element that it already knows, the point query and the step to a parent.
constexpr std::array later_lookup_phases{
  WindowsUiaPhase::actor_queued, WindowsUiaPhase::actor_budget, WindowsUiaPhase::wrap_equal,
  WindowsUiaPhase::hit_setup, WindowsUiaPhase::parent_read, WindowsUiaPhase::parent_wrap
};
constexpr std::array later_calls{WindowsUiaCall::hit, WindowsUiaCall::security, WindowsUiaCall::name, WindowsUiaCall::belongs, WindowsUiaCall::equal, WindowsUiaCall::parent};
template<class Values, class Value> bool includes(const Values& values, const Value& value) { return std::find(values.begin(), values.end(), value) != values.end(); }
// observe_first_uia keeps the last refusal when a wait, a pause, an open or an unqueued lookup throws. A
// fixture check that failed there would look like that refusal, so it is kept and thrown after the observation.
struct FirstRootChecks {
  const char* failed = nullptr;
  void expect(bool value, const char* why) {
    if (!value && !failed) failed = why;
    require(value, why);
  }
  template<class Body> UiaElement observe(Body body) const {
    UiaElement root;
    try { root = body(); } catch (...) { if (!failed) throw; }
    require(!failed, failed);
    return root;
  }
};
struct FirstRootFixture {
  FirstRootChecks checks;
  Fixture first, second;
  std::shared_ptr<WindowsUiaDiagnostic> first_diagnostic = std::make_shared<WindowsUiaDiagnostic>(), diagnostic = first_diagnostic, fresh;
  WindowsUiaBackend backend = first.backend;
  WindowsUiaDeadline deadline = WindowsUiaDeadline::max() - std::chrono::hours(1);
  WindowsUiaPhase phase = WindowsUiaPhase::root_element;
  WindowsUiaExpiry expiry = WindowsUiaExpiry::caller_wait;
  std::wstring code = L"no_ui_tree";
  int32_t status = 0;
  bool first_succeeds = false, first_stays_available = false, first_snapshots = true, second_admits = true, second_fails = false, current = true;
  bool first_exits = true;
  size_t opened = 0, waits = 0, pauses = 0;
  WindowsUiaDeadline waited_until{};
  std::function<void()> during_wait, during_open, during_second;

  FirstRootFixture() {
    backend.root = [this](const auto&) {
      ++first.roots;
      if (first_succeeds) return first.root;
      first_diagnostic->phase.store(phase);
      first_diagnostic->note_root_element_status(status);
      if (first_snapshots) first_diagnostic->note_timeout(expiry);
      throw Failure{code, L"first root refusal"};
    };
    backend.available = [this] { return first.roots == 0 || first_succeeds || first_stays_available; };
    backend.wait_exited = [this](auto limit) {
      ++waits; waited_until = limit;
      // Short slices, so that authority is looked at again while a late call still runs.
      checks.expect(first.closed == 1 && opened == 0 && limit <= std::chrono::steady_clock::now() + std::chrono::milliseconds(100),
        "uia-native.first-root-waits-between-close-and-open");
      if (during_wait) during_wait();
      if (!first_exits) std::this_thread::sleep_until(limit);
      return first_exits;
    };
    second.backend.root = [this](const auto& window) {
      ++second.roots;
      checks.expect(window.hwnd == first.window.hwnd && window.owner.process.pid == first.window.owner.process.pid,
        "uia-native.first-root-reuses-validated-window");
      if (second_admits) fresh->ticket_queued.store(true);
      if (during_second) during_second();
      if (second_fails) throw Failure{L"no_ui_tree", L"second root refusal"};
      return second.root;
    };
  }
  UiaElement observe() {
    return checks.observe([&] {
      UiaElement root;
      observe_first_uia(backend, diagnostic, deadline, [&] { return current; },
        [&](const auto& uia, const auto& facts) { facts->call = WindowsUiaCall::root; root = uia.root(first.window); facts->call.reset(); },
        [&](auto next, auto limit) {
          ++opened;
          checks.expect(next && next != first_diagnostic && !next->timeout_observation.load() && limit == deadline,
            "uia-native.first-root-fresh-diagnostics-and-original-deadline");
          checks.expect(first.closed == 1 && first_exits && waits > 0 && next->root_attempt == opened && next->root_exited == true,
            "uia-native.first-root-opens-only-after-the-retired-actor-exited");
          fresh = next;
          if (during_open) during_open();
          return second.backend;
        },
        [&](auto) {
          ++pauses;
          checks.expect(first.closed == 1 && first_exits && waits > 0 && opened == 0, "uia-native.first-root-pauses-between-exit-and-open");
        });
      return root;
    });
  }
};
// Every actor of one first observation, in the order in which it was opened. A lookup expires while it runs, as
// Windows showed, until the actor that answers. It is the root lookup, unless fails names a later one: then the root
// of that actor answers first. A pause is written down and takes no time.
struct FirstRootChain {
  struct Actor {
    std::shared_ptr<WindowsUiaDiagnostic> diagnostic;
    UiaElement root = std::make_shared<WindowsUiaElement>();
    size_t closes = 0, waits = 0, roots = 0;
    bool looked = false, exited = false;
    WindowsUiaDeadline left{};
    std::vector<WindowsUiaDeadline> pauses;
  };
  FirstRootChecks checks;
  std::vector<std::shared_ptr<Actor>> actors;
  size_t answers = SIZE_MAX, stuck = SIZE_MAX;
  WindowsUiaDeadline deadline = WindowsUiaDeadline::max() - std::chrono::hours(1);
  WindowsWindow window;
  bool current = true;
  std::vector<WindowsUiaCall> fails;
  std::function<void(Actor&, size_t)> on_lookup, on_wait, on_pause;
  WindowsUiaBackend backend;
  std::shared_ptr<WindowsUiaDiagnostic> diagnostic = std::make_shared<WindowsUiaDiagnostic>();

  FirstRootChain() { backend = open(diagnostic); }
  WindowsUiaBackend open(std::shared_ptr<WindowsUiaDiagnostic> next) {
    for (const auto& earlier : actors) checks.expect(earlier->closes == 1 && earlier->exited, "uia-native.first-root-never-opens-beside-an-earlier-actor");
    const auto actor = std::make_shared<Actor>(); const auto index = actors.size(); actor->diagnostic = std::move(next); actors.push_back(actor);
    WindowsUiaBackend result;
    const auto expire = [this, actor, index](WindowsUiaPhase phase) {
      actor->looked = true;
      actor->diagnostic->phase.store(phase);
      actor->diagnostic->note_timeout(WindowsUiaExpiry::caller_wait);
      if (on_lookup) on_lookup(*actor, index);
      throw Failure{L"no_ui_tree", L"lookup " + std::to_wstring(index)};
    };
    result.root = [this, actor, index, expire](const auto&) {
      ++actor->roots; actor->diagnostic->ticket_queued.store(true);
      if (index != answers && failing(index) == WindowsUiaCall::root) expire(WindowsUiaPhase::prepare_connection);
      return actor->root;
    };
    // Every later lookup of this fixture. An element of another actor would be a leftover of a failed attempt.
    result.overlay_hit = [this, actor, index, expire](const auto& root, POINT) {
      checks.expect(root == actor->root, "uia-native.first-observation-uses-only-its-own-actor");
      if (index != answers) expire(WindowsUiaPhase::hit_setup);
      return root;
    };
    result.available = [actor] { return !actor->looked; };
    result.close = [actor] { ++actor->closes; };
    result.wait_exited = [this, actor, index](auto limit) {
      ++actor->waits; if (on_wait) on_wait(*actor, index);
      if (index == stuck) std::this_thread::sleep_until(limit); else actor->exited = true;
      actor->left = std::chrono::steady_clock::now();
      return actor->exited;
    };
    return result;
  }
  void pause(WindowsUiaDeadline until) {
    auto& actor = *actors.back();
    const auto from = actor.pauses.empty() ? std::chrono::steady_clock::now() : actor.pauses.back();
    checks.expect(actor.closes == 1 && actor.exited, "uia-native.first-root-pauses-only-after-the-retired-actor-exited");
    checks.expect(until <= from + std::chrono::milliseconds(100), "uia-native.first-root-looks-at-authority-every-100-ms-of-a-pause");
    actor.pauses.push_back(until);
    if (on_pause) on_pause(actor, actors.size() - 1);
  }
  WindowsUiaCall failing(size_t index) const { return index < fails.size() ? fails[index] : WindowsUiaCall::root; }
  // The root, then the later lookup that this attempt is about. The hit stands for all of them.
  void look(const WindowsUiaBackend& uia, const std::shared_ptr<WindowsUiaDiagnostic>& facts, UiaElement& found) {
    const auto call = failing(facts->root_attempt);
    facts->call = WindowsUiaCall::root; const auto root = uia.root(window); facts->call.reset();
    if (call == WindowsUiaCall::root) { found = root; return; }
    facts->call = call; found = uia.overlay_hit(root, POINT{15, 15}); facts->call.reset();
  }
  UiaElement observe() {
    return checks.observe([&] {
      UiaElement found;
      observe_first_uia(backend, diagnostic, deadline, [&] { return current; }, [&](const auto& uia, const auto& facts) { look(uia, facts, found); },
        [&](auto next, auto) { return open(std::move(next)); }, [&](auto until) { pause(until); });
      return found;
    });
  }
  void refuses(size_t last, std::optional<bool> root_exited, const char* why) {
    try { observe(); }
    catch (const Failure& failure) {
      require(failure.code == L"no_ui_tree" && failure.message == L"lookup " + std::to_wstring(last) && actors.size() == last + 1 &&
        diagnostic == actors[last]->diagnostic && diagnostic->root_attempt == last && diagnostic->root_exited == root_exited &&
        diagnostic->call == failing(last), why);
      return;
    }
    throw std::runtime_error(why);
  }
};
}
size_t run_uia_native_tests() {
  size_t groups = 0; const auto test = [&](const std::function<void()>& body) { body(); ++groups; };
  test([] {
    const auto recovers = [](WindowsUiaPhase phase, WindowsUiaExpiry expiry) {
      FirstRootFixture fixture; fixture.phase = phase; fixture.expiry = expiry;
      fixture.during_open = [&] {
        fixture.first_diagnostic->phase.store(WindowsUiaPhase::security_cache);
        fixture.first_diagnostic->note_timeout(WindowsUiaExpiry::worker_budget);
      };
      const auto root = fixture.observe();
      require(root == fixture.second.root && root != fixture.first.root && fixture.opened == 1 && fixture.first.roots == 1 && fixture.second.roots == 1,
        "uia-native.first-root-recovers-once-on-a-distinct-actor");
      require(fixture.first_diagnostic->failure_phase(false) == phase && fixture.first_diagnostic->failure_expiry(false) == expiry &&
        fixture.diagnostic->failure_phase(false) == WindowsUiaPhase::none,
        "uia-native.first-root-late-first-diagnostic-cannot-enter-second");
      require(fixture.backend.hit(root, POINT{15, 15}) == fixture.second.element && fixture.first.points == 0,
        "uia-native.first-root-uses-replacement-for-later-observations");
      fixture.backend.close();
      require(fixture.first.closed == 1 && fixture.second.closed == 1, "uia-native.first-root-closes-adopted-actor");
    };
    // The two that Windows showed on 23 December 2026: after the last security fact was read, and at the
    // ticket's own check, which runs both before the lookup and after it.
    recovers(WindowsUiaPhase::security_current, WindowsUiaExpiry::caller_wait);
    recovers(WindowsUiaPhase::actor_current, WindowsUiaExpiry::worker_current);
    // The lookup finished in time, but its caller woke after the deadline and dropped the root.
    recovers(WindowsUiaPhase::actor_complete, WindowsUiaExpiry::caller_wait);
    // These three were refused until then because no run had shown them. A late answer to the cached security
    // read has no owner, and the fresh actor reads and classifies every security fact again.
    recovers(WindowsUiaPhase::security_cache, WindowsUiaExpiry::caller_wait);
    // The worker's check comes before ElementFromHandleBuildCache, so that call was never made.
    recovers(WindowsUiaPhase::root_element, WindowsUiaExpiry::worker_current);
    // The worker has no check of its own here today. One would find the same spent ticket and no root returned.
    recovers(WindowsUiaPhase::root_wrap, WindowsUiaExpiry::worker_current);
    for (const auto phase : first_root_phases)
      for (const auto expiry : {WindowsUiaExpiry::caller_wait, WindowsUiaExpiry::worker_current}) recovers(phase, expiry);
  });
  test([] {
    FirstRootFixture fixture; fixture.first_succeeds = true;
    require(fixture.observe() == fixture.first.root && fixture.opened == 0 && fixture.first.closed == 0,
      "uia-native.first-root-success-keeps-initial-actor");
  });
  test([] {
    const auto refuses = [](WindowsUiaPhase phase, WindowsUiaExpiry expiry, const char* why) {
      FirstRootFixture fixture; fixture.phase = phase; fixture.expiry = expiry;
      refusal([&] { fixture.observe(); });
      require(fixture.opened == 0 && fixture.first.roots == 1 && fixture.diagnostic == fixture.first_diagnostic, why);
    };
    // Before the lookup started, after a failed or malformed reply, or in another lookup: hit, children and parent.
    size_t others = 0;
    for (size_t index = 0; index < windows_uia_phases.size(); ++index) {
      const auto phase = static_cast<WindowsUiaPhase>(index);
      if (std::find(first_root_phases.begin(), first_root_phases.end(), phase) != first_root_phases.end()) continue;
      ++others;
      for (const auto expiry : {WindowsUiaExpiry::caller_wait, WindowsUiaExpiry::worker_current}) refuses(phase, expiry, "uia-native.first-root-other-phase-refused");
    }
    require(others + first_root_phases.size() == windows_uia_phases.size(), "uia-native.first-root-phases-are-distinct");
    refuses(static_cast<WindowsUiaPhase>(windows_uia_phases.size()), WindowsUiaExpiry::caller_wait, "uia-native.first-root-unknown-phase-refused");
    for (const auto phase : first_root_phases)
      for (const auto expiry : {WindowsUiaExpiry::worker_budget, WindowsUiaExpiry::none}) refuses(phase, expiry, "uia-native.first-root-other-expiry-refused");
    FirstRootFixture healthy; healthy.first_stays_available = true;
    refusal([&] { healthy.observe(); });
    FirstRootFixture unseen; unseen.first_snapshots = false;
    refusal([&] { unseen.observe(); });
    FirstRootFixture denied; denied.status = E_ACCESSDENIED;
    refusal([&] { denied.observe(); });
    FirstRootFixture changed; changed.code = L"changed";
    try { changed.observe(); throw std::runtime_error("uia-native.first-root-dropped-changed"); }
    catch (const Failure& failure) { require(failure.code == L"changed", "uia-native.first-root-keeps-changed"); }
    require(healthy.opened == 0 && unseen.opened == 0 && denied.opened == 0 && changed.opened == 0,
      "uia-native.first-root-unknown-authority-never-retries");
  });
  test([] {
    FirstRootFixture expired; expired.deadline = std::chrono::steady_clock::now();
    refusal([&] { expired.observe(); });
    require(expired.opened == 0 && expired.diagnostic == expired.first_diagnostic, "uia-native.first-root-expired-before-open");
    FirstRootFixture expired_worker; expired_worker.deadline = expired.deadline;
    expired_worker.phase = WindowsUiaPhase::runtime_id; expired_worker.expiry = WindowsUiaExpiry::worker_current;
    refusal([&] { expired_worker.observe(); });
    require(expired_worker.opened == 0, "uia-native.worker-expiry-cannot-extend-stop-deadline");
    FirstRootFixture stale; stale.during_open = [&] { stale.current = false; };
    refusal([&] { stale.observe(); });
    require(stale.opened == 1 && stale.second.roots == 0 && stale.second.closed == 1 && stale.diagnostic == stale.first_diagnostic,
      "uia-native.first-root-stale-after-open-keeps-original-failure");
    FirstRootFixture late; late.during_second = [&] { late.current = false; };
    refusal([&] { late.observe(); });
    require(late.opened == 1 && late.second.roots == 1, "uia-native.first-root-stale-result-cannot-escape");
    FirstRootFixture stale_worker; stale_worker.phase = WindowsUiaPhase::runtime_id;
    stale_worker.expiry = WindowsUiaExpiry::worker_current; stale_worker.current = false;
    refusal([&] { stale_worker.observe(); });
    require(stale_worker.opened == 0, "uia-native.worker-expiry-cannot-open-on-stale-authority");
  });
  test([] {
    // An actor that is still healthy answered. Its refusal is final, whatever phase and snapshot it carries.
    FirstRootFixture fixture; fixture.second_fails = true; fixture.second.backend.available = [] { return true; };
    fixture.during_second = [&] { fixture.fresh->phase.store(WindowsUiaPhase::security_current); fixture.fresh->note_timeout(WindowsUiaExpiry::caller_wait); };
    try { fixture.observe(); throw std::runtime_error("uia-native.first-root-missing-second-refusal"); }
    catch (const Failure& failure) {
      require(failure.code == L"no_ui_tree" && failure.message == L"second root refusal", "uia-native.first-root-keeps-second-refusal");
    }
    require(fixture.opened == 1 && fixture.first.roots == 1 && fixture.second.roots == 1 && fixture.diagnostic == fixture.fresh &&
      fixture.diagnostic->failure_phase(false) == WindowsUiaPhase::security_current, "uia-native.first-root-second-failure-is-terminal");
  });
  test([] {
    // The retired actor's thread never exits. Waiting ends 5 seconds before the Stop deadline and nothing opens.
    FirstRootFixture stuck; stuck.first_exits = false; stuck.deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(5250);
    try { stuck.observe(); throw std::runtime_error("uia-native.first-root-missing-stuck-refusal"); }
    catch (const Failure& failure) { require(failure.message == L"first root refusal", "uia-native.first-root-stuck-actor-keeps-original-refusal"); }
    require(stuck.opened == 0 && stuck.waits > 0 && stuck.waited_until == stuck.deadline - std::chrono::seconds(5) &&
      std::chrono::steady_clock::now() >= stuck.waited_until && stuck.diagnostic == stuck.first_diagnostic && stuck.diagnostic->root_exited == false,
      "uia-native.first-root-stuck-actor-is-never-replaced");
    // With less than that left the wait only asks: an actor that has exited is replaced without a pause, one that has not is not.
    FirstRootFixture asked; asked.deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(4500);
    require(asked.observe() == asked.second.root && asked.waits == 1 && asked.pauses == 0 && asked.waited_until < std::chrono::steady_clock::now(), "uia-native.first-root-late-retry-needs-no-wait");
    FirstRootFixture refused; refused.first_exits = false; refused.deadline = asked.deadline;
    refusal([&] { refused.observe(); });
    require(refused.opened == 0 && refused.waits == 1 && refused.diagnostic->root_exited == false, "uia-native.first-root-late-wait-cannot-spend-the-rest");
  });
  test([] {
    // Authority that ends during the wait ends it, whether or not the thread has exited by then.
    for (const bool exits : {true, false}) {
      FirstRootFixture fixture; fixture.first_exits = exits; fixture.during_wait = [&] { fixture.current = false; };
      fixture.deadline = std::chrono::steady_clock::now() + std::chrono::seconds(15);
      try { fixture.observe(); throw std::runtime_error("uia-native.first-root-missing-stale-wait-refusal"); }
      catch (const Failure& failure) { require(failure.message == L"first root refusal", "uia-native.first-root-stale-wait-keeps-original-refusal"); }
      require(fixture.opened == 0 && fixture.waits == 1 && fixture.diagnostic == fixture.first_diagnostic &&
        fixture.diagnostic->root_exited == (exits ? std::optional<bool>(true) : std::nullopt), "uia-native.first-root-never-opens-on-authority-lost-in-the-wait");
    }
    FirstRootFixture unknown; unknown.backend.wait_exited = {};
    refusal([&] { unknown.observe(); });
    require(unknown.opened == 0 && !unknown.diagnostic->root_exited, "uia-native.first-root-unknown-thread-is-never-replaced");
    FirstRootFixture failed; failed.during_wait = [] { throw std::runtime_error("fixture wait failed"); };
    refusal([&] { failed.observe(); });
    require(failed.opened == 0 && failed.waits == 1, "uia-native.first-root-failed-wait-keeps-original-refusal");
  });
  test([] {
    // Each lookup that runs out of its own ticket may start again, three times, and only one at a time.
    for (size_t answers = 0; answers <= 3; ++answers) {
      FirstRootChain chain; chain.answers = answers; const auto root = chain.observe();
      require(chain.actors.size() == answers + 1 && root == chain.actors[answers]->root && chain.diagnostic == chain.actors[answers]->diagnostic &&
        chain.diagnostic->root_attempt == answers && chain.actors[answers]->closes == 0, "uia-native.first-root-returns-only-the-answering-actor");
      chain.backend.close();
      for (const auto& actor : chain.actors) require(actor->closes == 1, "uia-native.first-root-closes-every-actor-once");
    }
    FirstRootChain spent; spent.refuses(3, true, "uia-native.first-root-stops-after-three-retries");
    require(spent.actors[2]->waits == 1 && spent.actors[3]->waits == 0 && spent.actors[3]->closes == 0, "uia-native.first-root-last-failure-waits-for-nothing");
    // Before each of them the retired actor's thread has exited and a longer pause has passed: 100, 400, then 1500 ms.
    constexpr std::array lengths{std::chrono::milliseconds(100), std::chrono::milliseconds(400), std::chrono::milliseconds(1500), std::chrono::milliseconds(0)};
    for (size_t index = 0; index < lengths.size(); ++index) {
      const auto& actor = *spent.actors[index];
      require(actor.pauses.size() == static_cast<size_t>(lengths[index] / std::chrono::milliseconds(100)), "uia-native.first-root-pauses-longer-before-each-retry");
      require(actor.pauses.empty() || actor.pauses.back() - actor.left >= lengths[index], "uia-native.first-root-pause-has-its-full-length");
    }
  });
  test([] {
    // A provider that is busy until a fixed moment refuses each earlier lookup at once. Without a pause between
    // them, every lookup would be spent before that moment. This is the driver's own pause, which really sleeps.
    FirstRootChain busy; const auto free_at = std::chrono::steady_clock::now() + std::chrono::milliseconds(300);
    const auto root = busy.checks.observe([&] {
      UiaElement found;
      observe_first_uia(busy.backend, busy.diagnostic, busy.deadline, [] { return true; }, [&](const auto& uia, const auto& facts) { busy.look(uia, facts, found); }, [&](auto next, auto) {
        if (std::chrono::steady_clock::now() >= free_at) busy.answers = busy.actors.size();
        return busy.open(std::move(next));
      });
      return found;
    });
    require(root == busy.actors.back()->root && busy.diagnostic->root_attempt > 0, "uia-native.first-root-outlasts-a-briefly-busy-provider");
    // A pause ends where the wait does, 5 seconds before the Stop deadline, and the retry after it still opens.
    FirstRootChain capped; capped.answers = 3; capped.deadline = std::chrono::steady_clock::now() + std::chrono::seconds(6);
    const auto last = capped.observe();
    require(last == capped.actors[3]->root && capped.actors[2]->pauses.back() == capped.deadline - std::chrono::seconds(5),
      "uia-native.first-root-pause-cannot-spend-the-rest-of-the-stop");
    // Authority that ends during a pause ends it at that slice, and nothing opens.
    FirstRootChain stale; stale.on_pause = [&](auto& actor, size_t index) { if (index == 1 && actor.pauses.size() == 2) stale.current = false; };
    stale.refuses(1, true, "uia-native.first-root-authority-lost-in-a-pause-keeps-the-last-refusal");
    require(stale.actors[1]->pauses.size() == 2, "uia-native.first-root-authority-lost-in-a-pause-ends-it");
    FirstRootChain failed; failed.on_pause = [](auto&, size_t) { throw std::runtime_error("fixture pause failed"); };
    failed.refuses(0, true, "uia-native.first-root-failed-pause-keeps-original-refusal");
  });
  test([] {
    FirstRootChain stuck; stuck.stuck = 1; stuck.deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(5100);
    stuck.refuses(1, false, "uia-native.first-root-stuck-replacement-is-never-replaced");
    FirstRootChain stale; stale.on_wait = [&](auto&, size_t index) { if (index == 1) stale.current = false; };
    stale.refuses(1, true, "uia-native.first-root-stale-second-wait-keeps-the-last-refusal");
    // The same eligibility rule holds for every lookup: a recorded HRESULT, another expiry side, a phase
    // outside the running lookup and another code each end it.
    FirstRootChain denied; denied.on_lookup = [](auto& actor, size_t index) {
      if (index != 1) return;
      actor.diagnostic->timeout_observation.store(0); actor.diagnostic->note_root_element_status(E_ACCESSDENIED); actor.diagnostic->note_timeout(WindowsUiaExpiry::caller_wait);
    };
    denied.refuses(1, true, "uia-native.first-root-denied-replacement-is-final");
    for (const auto expiry : {WindowsUiaExpiry::worker_budget, WindowsUiaExpiry::none}) {
      FirstRootChain other; other.on_lookup = [&](auto& actor, size_t index) {
        if (index == 2) { actor.diagnostic->timeout_observation.store(0); actor.diagnostic->note_timeout(expiry); }
      };
      other.refuses(2, true, "uia-native.first-root-other-expiry-of-a-replacement-is-final");
    }
    FirstRootChain queued; queued.on_lookup = [](auto& actor, size_t index) {
      if (index != 1) return;
      actor.diagnostic->timeout_observation.store(0); actor.diagnostic->phase.store(WindowsUiaPhase::actor_queued); actor.diagnostic->note_timeout(WindowsUiaExpiry::caller_wait);
    };
    queued.refuses(1, true, "uia-native.first-root-unstarted-replacement-is-final");
    FirstRootChain secure; secure.on_lookup = [](auto&, size_t index) { if (index == 1) throw Failure{L"secure_desktop", L"fixture desktop"}; };
    try { secure.observe(); throw std::runtime_error("uia-native.first-root-dropped-secure-desktop"); }
    catch (const Failure& failure) { require(failure.code == L"secure_desktop" && secure.actors.size() == 2, "uia-native.first-root-secure-desktop-is-final"); }
    // So does an exception that is no refusal, even from a lookup whose ticket ran out as well.
    FirstRootChain broken; broken.on_lookup = [](auto&, size_t) { throw std::logic_error("fixture lookup broke"); };
    bool kept = false;
    try { broken.observe(); } catch (const std::logic_error&) { kept = true; } catch (const Failure&) {}
    require(kept && broken.actors.size() == 1 && broken.actors[0]->closes == 0, "uia-native.first-root-other-exceptions-are-final");
    // Authority that was lost during the lookup itself leaves the actor to its owner: no close, no wait.
    FirstRootChain gone; gone.on_lookup = [&](auto&, size_t) { gone.current = false; };
    gone.refuses(0, std::nullopt, "uia-native.first-root-authority-lost-in-the-lookup-keeps-its-refusal");
    require(gone.actors[0]->closes == 0 && gone.actors[0]->waits == 0, "uia-native.first-root-authority-lost-in-the-lookup-touches-nothing");
  });
  test([] {
    // A later lookup that runs out ends its whole attempt: the next one starts at the root of a fresh actor.
    for (const auto call : later_calls)
      for (size_t answers = 1; answers <= 3; ++answers) {
        FirstRootChain chain; chain.answers = answers; chain.fails.assign(answers + 1, call); const auto found = chain.observe();
        require(chain.actors.size() == answers + 1 && found == chain.actors[answers]->root && chain.diagnostic == chain.actors[answers]->diagnostic &&
          chain.diagnostic->root_attempt == answers && !chain.diagnostic->call, "uia-native.first-observation-returns-only-the-answering-actor");
        for (const auto& actor : chain.actors) require(actor->roots == 1, "uia-native.first-observation-starts-again-at-the-root");
      }
    // All lookups share the three retries, whichever of them runs out, and the pauses stay the same.
    FirstRootChain shared; shared.fails = {WindowsUiaCall::root, WindowsUiaCall::hit, WindowsUiaCall::belongs, WindowsUiaCall::root};
    shared.refuses(3, true, "uia-native.first-observation-shares-three-retries");
    require(shared.actors[0]->pauses.size() == 1 && shared.actors[1]->pauses.size() == 4 && shared.actors[2]->pauses.size() == 15 && shared.actors[3]->pauses.empty(),
      "uia-native.first-observation-keeps-the-pauses");
    // Authority that is lost while a retried observation runs refuses it, although every lookup answered.
    FirstRootChain late; late.answers = 1; late.fails = {WindowsUiaCall::hit, WindowsUiaCall::hit};
    bool looked = false;
    refusal([&] {
      late.checks.observe([&] {
        UiaElement found;
        observe_first_uia(late.backend, late.diagnostic, late.deadline, [&] { return late.current; }, [&](const auto& uia, const auto& facts) {
          late.look(uia, facts, found); late.current = false; looked = true;
        }, [&](auto next, auto) { return late.open(std::move(next)); }, [&](auto until) { late.pause(until); });
        return found;
      });
    });
    require(looked && late.actors.size() == 2 && !late.diagnostic->call, "uia-native.first-observation-stale-result-cannot-escape");
  });
  test([] {
    // Which phases of a later lookup may start again, for both sides that can see its ticket run out.
    const auto recovers = [](WindowsUiaCall call, WindowsUiaPhase phase, WindowsUiaExpiry expiry) {
      FirstRootChain chain; chain.answers = 1; chain.fails = {call, call};
      chain.on_lookup = [&](auto& actor, size_t) {
        actor.diagnostic->timeout_observation.store(0); actor.diagnostic->phase.store(phase); actor.diagnostic->note_timeout(expiry);
      };
      try { const auto found = chain.observe(); return chain.actors.size() == 2 && found == chain.actors[1]->root; }
      catch (const Failure& failure) {
        require(failure.message == L"lookup 0" && chain.actors.size() == 1 && chain.actors[0]->closes == 0, "uia-native.later-lookup-refusal-is-final");
        return false;
      }
    };
    // The one that Windows showed on 23 December 2026: the first point query, seen by its caller.
    require(recovers(WindowsUiaCall::hit, WindowsUiaPhase::hit_setup, WindowsUiaExpiry::caller_wait), "uia-native.first-hit-recovers");
    for (const auto call : later_calls)
      for (size_t index = 0; index <= windows_uia_phases.size(); ++index) {
        const auto phase = static_cast<WindowsUiaPhase>(index);
        const bool running = includes(first_root_phases, phase) || includes(later_lookup_phases, phase);
        for (const auto expiry : {WindowsUiaExpiry::caller_wait, WindowsUiaExpiry::worker_current})
          require(recovers(call, phase, expiry) == running, "uia-native.later-lookup-retries-only-while-it-runs");
        for (const auto expiry : {WindowsUiaExpiry::worker_budget, WindowsUiaExpiry::none})
          require(!recovers(call, phase, expiry), "uia-native.later-lookup-other-expiry-refused");
      }
  });
  test([] {
    // A later lookup's refusal in time is final, also when its caller woke too late. A finished answer whose caller
    // woke too late counts as a timeout and is repeated: actor_complete with caller_wait above.
    const auto refuses = [](const std::function<void(FirstRootChain&, FirstRootChain::Actor&)>& answer) {
      FirstRootChain chain; chain.fails = {WindowsUiaCall::hit}; chain.on_lookup = [&](auto& actor, size_t) { answer(chain, actor); };
      chain.refuses(0, std::nullopt, "uia-native.later-lookup-answer-is-final");
      require(chain.actors[0]->closes == 0 && chain.actors[0]->waits == 0, "uia-native.later-lookup-answer-touches-nothing");
    };
    refuses([](auto&, auto& actor) { actor.looked = false; });
    refuses([](auto&, auto& actor) { actor.diagnostic->timeout_observation.store(0); });
    refuses([](auto&, auto& actor) { actor.diagnostic->timeout_observation.store(0); actor.diagnostic->note_root_element_status(E_ACCESSDENIED); actor.diagnostic->note_timeout(WindowsUiaExpiry::caller_wait); });
    // The worker refused in time and sampled first, so the caller's own late sample changes nothing.
    refuses([](auto&, auto& actor) { actor.diagnostic->timeout_observation.store(0); actor.diagnostic->note_timeout(WindowsUiaExpiry::none); actor.diagnostic->note_timeout(WindowsUiaExpiry::caller_wait); });
    refuses([](auto& chain, auto&) { chain.current = false; });
    FirstRootChain secure; secure.fails = {WindowsUiaCall::security}; secure.on_lookup = [](auto&, size_t) { throw Failure{L"secure_desktop", L"fixture desktop"}; };
    try { secure.observe(); throw std::runtime_error("uia-native.later-lookup-dropped-secure-desktop"); }
    catch (const Failure& failure) { require(failure.code == L"secure_desktop" && secure.actors.size() == 1, "uia-native.later-lookup-secure-desktop-is-final"); }
    // A refusal of the owner's own, between two lookups, is none of the provider's, whatever the actor sampled before.
    FirstRootChain own;
    refusal([&] {
      observe_first_uia(own.backend, own.diagnostic, own.deadline, [] { return true; }, [&](const auto&, const auto& facts) {
        own.actors[0]->looked = true; facts->phase.store(WindowsUiaPhase::hit_setup); facts->note_timeout(WindowsUiaExpiry::caller_wait);
        throw Failure{L"no_ui_tree", L"owner"};
      }, [&](auto next, auto) { return own.open(std::move(next)); }, [&](auto until) { own.pause(until); });
    });
    require(own.actors.size() == 1 && own.actors[0]->closes == 0, "uia-native.first-observation-own-refusal-is-final");
  });
  test([] {
    // The real actor, without a window or an element: its thread exits after close and not before.
    const auto real = WindowsUiaBackend::system();
    require(!real.wait_exited(std::chrono::steady_clock::now()), "uia-native.open-actor-has-not-exited");
    real.close();
    require(real.wait_exited(std::chrono::steady_clock::now() + std::chrono::seconds(10)) && !real.available(), "uia-native.closed-actor-thread-exits");
  });
  test([] {
    FirstRootFixture fixture; fixture.second_admits = false; fixture.second_fails = true;
    try { fixture.observe(); throw std::runtime_error("uia-native.first-root-missing-original-refusal"); }
    catch (const Failure& failure) {
      require(failure.code == L"no_ui_tree" && failure.message == L"first root refusal", "uia-native.first-root-preserves-unadmitted-refusal");
    }
    require(fixture.opened == 1 && fixture.second.roots == 1 && fixture.second.closed == 1 && fixture.diagnostic == fixture.first_diagnostic,
      "uia-native.first-root-keeps-prior-diagnostic-until-admission");
    // The same with a plain count that no fixture check can interrupt: that refusal is final, so nothing opens after it.
    FirstRootFixture plain; plain.second_admits = false; plain.second_fails = true; plain.backend.wait_exited = [](auto) { return true; };
    size_t opens = 0;
    refusal([&] {
      observe_first_uia(plain.backend, plain.diagnostic, plain.deadline, [] { return true; },
        [&](const auto& uia, const auto& facts) { facts->call = WindowsUiaCall::root; (void)uia.root(plain.first.window); },
        [&](auto, auto) { ++opens; return plain.second.backend; }, [](auto) {});
    });
    require(opens == 1 && plain.second.roots == 1 && plain.diagnostic == plain.first_diagnostic, "uia-native.first-root-unqueued-replacement-is-final");
  });
  test([] {
    SlowApp app; const auto old = app.step(); app.slow = {"focused"};
    refusal_with(L"no_ui_tree", L"", [&] { (void)app.uia.focused(old); });
    // The step that failed stays failed, also when it asks again.
    app.slow.clear(); refusal([&] { (void)app.uia.root(app.window()); }); refusal([&] { (void)app.uia.security(old); });
    require(app.workers.size() == 1 && !app.uia.available(), "uia-native.recovery-never-repeats-inside-a-step");
    const auto fresh = app.step();
    require(app.workers.size() == 2 && app.uia.available() && fresh == app.workers[1]->app.root && app.workers[0]->app.closed == 1 && app.uia.focused(fresh) == app.workers[1]->app.element,
      "uia-native.recovery-next-step-reads-again");
    require(!app.uia.owns(old) && app.uia.owns(fresh), "uia-native.recovery-old-element-has-no-owner");
    refusal_with(L"stale_ref", L"", [&] { (void)app.uia.security(app.workers[0]->app.element); });
    refusal_with(L"stale_ref", L"", [&] { (void)app.uia.equal(fresh, old); });
    refusal_with(L"stale_ref", L"", [&] { (void)app.uia.belongs(app.workers[0]->app.element, app.window()); });
  });
  test([] {
    // An observation of a retired worker is never fresh, so nothing can be pressed on the strength of it.
    SlowApp app; WindowsUiaObserver observer(app.uia, [&] { return app.clock; });
    observer.begin_step(true); const auto observed = observer.focused(app.window()); require(observer.fresh(observed), "uia-native.recovery-observation-starts-fresh");
    app.slow = {"root"}; observer.begin_step(true); refusal([&] { (void)observer.focused(app.window()); }); require(!observer.fresh(observed), "uia-native.recovery-spent-worker-is-not-fresh");
    app.slow.clear(); observer.begin_step(true); const auto next = observer.focused(app.window());
    require(observer.fresh(next) && !observer.fresh(observed), "uia-native.recovery-replacement-does-not-revive-an-observation");
  });
  test([] {
    // Only the first question of a step, and only a root lookup, may start a worker.
    SlowApp app; const auto old = app.step(); app.slow = {"focused"}; refusal([&] { (void)app.uia.focused(old); }); app.slow.clear();
    refusal([&] { (void)app.uia.root(app.window()); });
    app.uia.begin_step(true); refusal([&] { (void)app.uia.security(old); }); refusal([&] { (void)app.uia.root(app.window()); });
    app.uia.begin_step(false); refusal([&] { (void)app.uia.root(app.window()); }); require(app.workers.size() == 1, "uia-native.recovery-needs-a-step-that-starts-with-a-lookup");
    (void)app.step(); require(app.workers.size() == 2, "uia-native.recovery-after-refused-steps");
  });
  test([] {
    SlowApp app; app.slow = {"root"};
    for (size_t i = 0; i <= windows_uia_replacements; ++i) { refusal_with(L"no_ui_tree", L"", [&] { (void)app.step(); }); app.clock += 100; }
    require(app.workers.size() == windows_uia_replacements + 1, "uia-native.recovery-limited-replacements");
    try { (void)app.step(); throw std::runtime_error("uia-native.recovery-limit-missing"); }
    catch (const Failure& failure) { require(failure.reason == L"app_not_responding" && failure.message.starts_with(L"Slow") && failure.message.find(L'\n') == std::wstring::npos, "uia-native.recovery-names-the-silent-app"); }
    app.slow.clear(); refusal_with(L"no_ui_tree", L"app_not_responding", [&] { (void)app.step(); });
    require(app.workers.size() == windows_uia_replacements + 1, "uia-native.recovery-limit-opens-nothing");
    app.clock = 1000 + windows_uia_replacement_window_ms + 99; refusal([&] { (void)app.step(); });
    app.clock += 1; (void)app.step(); require(app.workers.size() == windows_uia_replacements + 2, "uia-native.recovery-limit-is-a-sliding-minute");
  });
  test([] {
    // Threads that never return are bounded over any time, not only within a minute.
    SlowApp app; app.slow = {"root"}; app.late_threads = true;
    for (size_t i = 0; i < 12; ++i) { refusal([&] { (void)app.step(); }); app.clock += windows_uia_replacement_window_ms; }
    require(app.workers.size() == 5, "uia-native.recovery-abandoned-threads-are-bounded");
    for (const auto& worker : app.workers) worker->exited = true;
    app.slow.clear(); (void)app.step(); require(app.workers.size() == 6, "uia-native.recovery-ended-threads-free-the-limit");
  });
  test([] {
    // The action began and its result is unknown: nothing is replaced, repeated or read again.
    SlowApp app; const auto root = app.step(); app.slow = {"act"};
    refusal_with(L"changed", L"action_unconfirmed", [&] { (void)app.commit(root); }); app.slow.clear();
    refusal([&] { (void)app.commit(root); });
    require(app.uia.unanswered(), "uia-native.recovery-remembers-an-unanswered-action");
    for (int i = 0; i < 3; ++i) { app.clock += windows_uia_replacement_window_ms; refusal_with(L"no_ui_tree", L"action_unconfirmed", [&] { (void)app.step(); }); }
    require(app.workers.size() == 1 && app.workers[0]->actions == 1, "uia-native.recovery-never-crosses-an-unknown-action");
  });
  test([] {
    // The action answered, but the check of its effect in the same step did not.
    SlowApp app; const auto root = app.step(); require(app.commit(root), "uia-native.recovery-action"); app.slow = {"security"};
    refusal_with(L"changed", L"action_unconfirmed", [&] { (void)app.uia.security(app.workers[0]->app.element); }); app.slow.clear();
    refusal_with(L"no_ui_tree", L"action_unconfirmed", [&] { (void)app.step(); }); require(app.workers.size() == 1, "uia-native.recovery-never-crosses-an-unverified-action");
    // A later step that only reads is not that action.
    SlowApp later; require(later.commit(later.step()), "uia-native.recovery-confirmed-action"); const auto next = later.step(); later.slow = {"focused"};
    refusal_with(L"no_ui_tree", L"", [&] { (void)later.uia.focused(next); }); later.slow.clear(); (void)later.step(); require(later.workers.size() == 2, "uia-native.recovery-after-a-confirmed-action");
  });
  test([] {
    // The ticket ran out while the action was still being prepared, so nothing was done.
    SlowApp app; const auto root = app.step(); app.slow = {"prepare"}; refusal_with(L"no_ui_tree", L"", [&] { (void)app.commit(root); }); app.slow.clear();
    require(app.workers[0]->actions == 0 && app.workers.size() == 1, "uia-native.recovery-unstarted-action-did-nothing"); (void)app.step(); require(app.workers.size() == 2, "uia-native.recovery-after-an-unstarted-action");
  });
  test([] {
    // The app answered the action with an error. It may have happened, the step says so, and the next step looks again.
    SlowApp app; const auto root = app.step(); app.slow = {"error"}; refusal_with(L"changed", L"outcome_unknown", [&] { (void)app.commit(root); }); app.slow.clear();
    (void)app.step(); require(app.workers.size() == 1 && app.workers[0]->actions == 1, "uia-native.recovery-answered-error-keeps-the-worker"); require(!app.uia.unanswered(), "uia-native.recovery-answered-error-is-not-unanswered");
    const auto none = uia_commit_failure(UiaCommitStep::checking, true), late = uia_commit_failure(UiaCommitStep::preparing, false), prepared = uia_commit_failure(UiaCommitStep::preparing, true);
    require(!none && !late && prepared && prepared->code == L"changed" && prepared->reason.empty(), "uia-native.commit-names-only-an-issued-action");
  });
  test([] {
    // A menu scan that is always too slow costs one worker, not one at every look.
    SlowApp app; app.slow = {"menus"}; const auto root = app.step(); refusal_with(L"no_ui_tree", L"", [&] { (void)app.uia.menu_shortcuts(root); });
    for (int i = 0; i < 10; ++i) { const auto next = app.step(); refusal_with(L"no_ui_tree", L"", [&] { (void)app.uia.menu_shortcuts(next); }); require(app.uia.available() && app.uia.focused(next) == app.workers.back()->app.element, "uia-native.recovery-looks-without-slow-menus"); }
    require(app.workers.size() == 2, "uia-native.recovery-slow-menus-cost-one-worker");
    app.slow.clear(); app.clock += windows_uia_replacement_window_ms; require(app.uia.menu_shortcuts(app.step()).has_value(), "uia-native.recovery-asks-for-menus-again");
  });
  test([] {
    SlowApp app; app.slow = {"root"}; refusal([&] { (void)app.step(); }); app.slow.clear(); app.uia.close(); refusal([&] { (void)app.step(); });
    require(app.workers.size() == 1 && app.workers[0]->app.closed == 1 && !app.uia.available(), "uia-native.recovery-ends-with-close");
  });
  test([] {
    // Without a window there is no real element here, so this proves only that an element of no worker is refused.
    const auto first = WindowsUiaBackend::system(), second = WindowsUiaBackend::system();
    require(!first.owns({}) && !first.owns(std::make_shared<WindowsUiaElement>(1)) && !second.owns(std::make_shared<WindowsUiaElement>(1)), "uia-native.actor-owns-only-its-elements"); first.close(); second.close();
  });
  test([] {
    // Pointer lookup: Windows names the element, so a wide app costs a few reads.
    HitFixture fixture; for (uint64_t id = 100; id < 500; ++id) fixture.add(id, 1, {0, 0, 5, 5});
    require(fixture.resolve() == fixture.selected && fixture.tree_reads <= 1 && fixture.security_reads <= 3, "uia-native.hit-asks-windows-first");
    // A password or disabled field is returned, so that its caller can refuse it.
    fixture.states[2].password = true; fixture.states[2].enabled = false; require(fixture.resolve() == fixture.selected, "uia-native.hit-reports-a-secure-field");
    // Windows named the container; the field below it is still found.
    HitFixture nested; nested.add(3, 2, {12, 12, 10, 10}); nested.states[3].password = true; require(nested.resolve()->identity == 3, "uia-native.hit-looks-below-a-named-container");
    nested.add(4, 2, {12, 12, 10, 10}); refusal([&] { nested.resolve(); });
  });
  test([] {
    // An answer that cannot be placed in the approved app changes nothing: the old search decides.
    for (const auto wrong : {"point", "process", "bounds", "parent", "ambiguous"}) {
      HitFixture fixture; const std::string_view kind(wrong);
      if (kind == "point") fixture.on = [&](std::string_view operation) { if (operation == "point") throw Failure{L"no_ui_tree", L"fixture point refused"}; };
      if (kind == "process") { fixture.add(9, 0, {0, 0, 100, 100}); fixture.facts[9].pid = 202; fixture.raw = fixture.normalized = fixture.elements[9]; }
      if (kind == "bounds") { fixture.add(9, 1, {50, 50, 5, 5}); fixture.raw = fixture.normalized = fixture.elements[9]; }
      if (kind == "parent") { fixture.add(9, 0, {0, 0, 100, 100}); fixture.raw = fixture.normalized = fixture.elements[9]; }
      if (kind == "ambiguous") { fixture.add(9, 0, {0, 0, 100, 100}); fixture.raw = fixture.normalized = fixture.elements[9]; fixture.add(3, 1, {10, 10, 20, 20}); refusal([&] { fixture.resolve(); }); continue; }
      require(fixture.resolve() == fixture.selected && fixture.tree_reads >= 2, "uia-native.hit-falls-back-to-the-search");
    }
    HitFixture spent; spent.on = [&](std::string_view operation) { if (operation == "normalize") spent.elapsed = 50; };
    refusal([&] { spent.resolve(); }); require(spent.tree_reads == 0, "uia-native.hit-spent-ticket-has-no-second-search");
    HitFixture foreign; foreign.states[2].pid = 202; refusal([&] { foreign.resolve(); });
  });
  test([] {
    PointFixture fixture; fixture.backend.point = {}; fixture.backend.normalize = {};
    for (uint64_t id = 10; id < 5010; ++id) fixture.facts[id] = {101, {static_cast<int>(id)}, WindowsRect{0, 0, 100, 100}};
    require(fixture.member() && fixture.metadata_reads == 3 && fixture.parent_reads == 1 && fixture.security_reads == 1 &&
        fixture.points == 0 && fixture.normalizations == 0, "uia-native.overlay-membership-rechecks-ancestry-without-point-or-subtree-search");
    fixture.facts[2].pid = 202; refusal([&] { fixture.member(); });
    require(fixture.security_reads == 1, "uia-native.overlay-membership-never-reuses-an-earlier-positive-proof");
  });
  test([] {
    PointFixture fixture; fixture.parents[2] = std::make_shared<WindowsUiaElement>(3); fixture.facts[3] = {101, {3}, WindowsRect{0, 0, 100, 100}};
    refusal([&] { fixture.member(); }); require(fixture.security_reads == 0, "uia-native.overlay-membership-same-process-other-root-refused");
    fixture.parents[3] = fixture.root; fixture.facts[3].pid = 202; refusal([&] { fixture.member(); });
    fixture.facts[3].pid = 101; fixture.facts[3].runtime_id = {1}; refusal([&] { fixture.member(); });
  });
  test([] {
    PointFixture fixture; fixture.parents[2] = fixture.selected; refusal([&] { fixture.member(); });
    require(fixture.parent_reads == 1 && fixture.security_reads == 0, "uia-native.overlay-membership-cycle-is-bounded");
    fixture.parents[2] = fixture.root; fixture.equality = false; refusal([&] { fixture.member(); });
  });
  test([] {
    PointFixture fixture; auto cursor = fixture.selected;
    for (uint64_t id = 3; id < 38; ++id) {
      const auto parent = std::make_shared<WindowsUiaElement>(id); fixture.parents[cursor->identity] = parent;
      fixture.facts[id] = {101, {static_cast<int>(id)}, WindowsRect{0, 0, 100, 100}}; cursor = parent;
    }
    fixture.parents[cursor->identity] = fixture.root; refusal([&] { fixture.member(); });
    require(fixture.parent_reads == 32 && fixture.security_reads == 0, "uia-native.overlay-membership-depth-cannot-expand-the-ticket");
  });
  test([] {
    PointFixture fixture; fixture.facts[2].bounds.reset(); refusal([&] { fixture.member(); });
    fixture.facts[2].bounds = WindowsRect{20, 20, 20, 20}; refusal([&] { fixture.member(); });
    fixture.facts[2].bounds = fixture.security.bounds; fixture.facts[1].runtime_id.clear(); refusal([&] { fixture.member(); });
    fixture.facts[1].runtime_id = {1}; fixture.security.password = true; refusal([&] { fixture.member(); });
    fixture.security = UiaSecurity{}; refusal([&] { fixture.member(); });
  });
  test([] {
    PointFixture fixture; fixture.security.bounds = WindowsRect{10, 10, 21, 20}; refusal([&] { fixture.member(); });
    fixture.security.bounds = fixture.facts[2].bounds; fixture.security.pid = 202; refusal([&] { fixture.member(); });
    fixture.security.pid = 101; fixture.security.enabled = false; refusal([&] { fixture.member(); });
  });
  test([] {
    for (const auto late : {"metadata", "parent", "equal", "security"}) {
      PointFixture fixture; fixture.on = [&](std::string_view operation) { if (operation == late) fixture.elapsed = 50; };
      refusal([&] { fixture.member(); }); require(fixture.points == 0 && fixture.normalizations == 0, "uia-native.overlay-membership-late-result-has-no-fallback");
    }
    PointFixture fixture; fixture.on = [&](std::string_view operation) { if (operation == "parent") fixture.alive = false; };
    refusal([&] { fixture.member(); }); require(fixture.security_reads == 0, "uia-native.overlay-membership-cancelled-proof-cannot-publish");
  });
  test([] {
    for (const auto failed : {"metadata", "parent", "equal", "security"}) {
      PointFixture fixture; fixture.on = [&](std::string_view operation) { if (operation == failed) throw Failure{L"no_ui_tree", L"fixture membership unknown"}; };
      refusal([&] { fixture.member(); });
    }
    PointFixture fixture; fixture.backend.metadata = {}; refusal([&] { fixture.member(); });
  });
  test([] {
    PointFixture fixture;
    // Thousands of unrelated nodes cannot turn a native point lookup into a subtree scan.
    for (uint64_t id = 10; id < 5010; ++id) fixture.facts[id] = {101, {static_cast<int>(id)}, WindowsRect{0, 0, 100, 100}};
    require(fixture.resolve() == fixture.selected && fixture.points == 1 && fixture.normalizations == 1 && fixture.parent_reads == 1 &&
        fixture.metadata_reads == 4 && fixture.security_reads == 1, "uia-native.overlay-point-work-follows-ancestry-not-subtree-size");
  });
  test([] {
    PointFixture fixture; fixture.raw = std::make_shared<WindowsUiaElement>(3); fixture.facts[3] = {101, {3}, WindowsRect{10, 10, 20, 20}}; fixture.parents[3] = fixture.selected;
    require(fixture.resolve() == fixture.selected && fixture.parent_reads == 2, "uia-native.overlay-raw-child-normalizes-only-to-observed-parent");
    fixture.parents[3] = fixture.root; refusal([&] { fixture.resolve(); });
  });
  test([] {
    PointFixture fixture; fixture.facts[2].pid = 202; refusal([&] { fixture.resolve(); });
    require(fixture.security_reads == 0 && fixture.parent_reads == 0, "uia-native.overlay-foreign-point-refused-before-security");
  });
  test([] {
    PointFixture fixture; fixture.parents[2] = std::make_shared<WindowsUiaElement>(3); fixture.facts[3] = {101, {3}, WindowsRect{0, 0, 100, 100}};
    refusal([&] { fixture.resolve(); }); require(fixture.security_reads == 0, "uia-native.overlay-same-process-different-root-refused");
    fixture.parents[3] = fixture.root; fixture.facts[3].pid = 202; refusal([&] { fixture.resolve(); });
  });
  test([] {
    PointFixture fixture; fixture.parents[2] = fixture.selected; refusal([&] { fixture.resolve(); });
    require(fixture.parent_reads == 1 && fixture.security_reads == 0, "uia-native.overlay-cycle-refused-without-security-or-content");
    fixture.parents[2] = fixture.root; fixture.equality = false; refusal([&] { fixture.resolve(); });
    fixture.equality = true; fixture.facts[2].runtime_id = fixture.facts[1].runtime_id; refusal([&] { fixture.resolve(); });
  });
  test([] {
    PointFixture fixture; fixture.on = [&](std::string_view operation) {
      if (operation == "metadata" && fixture.metadata_reads == 3) fixture.facts[2].runtime_id = {3};
    };
    refusal([&] { fixture.resolve(); }); require(fixture.security_reads == 0, "uia-native.overlay-normalization-cannot-change-runtime-identity");
  });
  test([] {
    PointFixture fixture;
    auto cursor = fixture.selected;
    for (uint64_t id = 3; id < 38; ++id) {
      const auto parent = std::make_shared<WindowsUiaElement>(id); fixture.parents[cursor->identity] = parent;
      fixture.facts[id] = {101, {static_cast<int>(id)}, WindowsRect{0, 0, 100, 100}}; cursor = parent;
    }
    fixture.parents[cursor->identity] = fixture.root; refusal([&] { fixture.resolve(); });
    require(fixture.parent_reads == 32 && fixture.security_reads == 0, "uia-native.overlay-ancestry-depth-is-bounded");
  });
  test([] {
    for (const auto bounds : {std::optional<WindowsRect>{}, std::optional<WindowsRect>{WindowsRect{10, 10, 0, 20}},
        std::optional<WindowsRect>{WindowsRect{20, 20, 20, 20}}, std::optional<WindowsRect>{WindowsRect{WindowsRect::bound, 0, 20, 20}}}) {
      PointFixture fixture; fixture.facts[2].bounds = bounds; refusal([&] { fixture.resolve(); }); require(fixture.security_reads == 0, "uia-native.overlay-invalid-or-offpoint-metadata-refused");
    }
    PointFixture fixture; fixture.facts[2].runtime_id.clear(); refusal([&] { fixture.resolve(); });
    fixture.facts[2].runtime_id.assign(65, 1); refusal([&] { fixture.resolve(); });
    fixture.facts[2].runtime_id = {2}; fixture.facts[1].pid = 0; refusal([&] { fixture.resolve(); });
  });
  test([] {
    PointFixture fixture; fixture.security.password = true; refusal([&] { fixture.resolve(); });
    fixture.security = UiaSecurity{}; refusal([&] { fixture.resolve(); });
    fixture.security.pid = 101; fixture.security.password = false; fixture.security.enabled = true; fixture.security.bounds = WindowsRect{10, 10, 21, 20};
    refusal([&] { fixture.resolve(); }); fixture.security.bounds = fixture.facts[2].bounds; fixture.security.pid = 202; refusal([&] { fixture.resolve(); });
  });
  test([] {
    for (const auto late : {"point", "normalize", "metadata", "parent", "equal", "security"}) {
      PointFixture fixture; fixture.on = [&](std::string_view operation) { if (operation == late) fixture.elapsed = 50; };
      refusal([&] { fixture.resolve(); }); require(fixture.points <= 1 && fixture.normalizations <= 1, "uia-native.overlay-late-work-cannot-retry-or-renew-ticket");
    }
    PointFixture fixture; fixture.on = [&](std::string_view operation) { if (operation == "parent") fixture.alive = false; };
    refusal([&] { fixture.resolve(); }); require(fixture.security_reads == 0, "uia-native.overlay-cancelled-ancestry-cannot-publish");
  });
  test([] {
    for (const auto failed : {"point", "normalize", "metadata", "parent", "equal", "security"}) {
      PointFixture fixture; fixture.on = [&](std::string_view operation) { if (operation == failed) throw Failure{L"no_ui_tree", L"fixture unknown native result"}; };
      refusal([&] { fixture.resolve(); });
    }
    PointFixture fixture; fixture.raw.reset(); refusal([&] { fixture.resolve(); });
    fixture.raw = fixture.selected; fixture.normalized.reset(); refusal([&] { fixture.resolve(); });
    fixture.normalized = fixture.selected; fixture.backend.current = {}; refusal([&] { fixture.resolve(); });
  });
  test([] {
    VARIANT value{}; value.vt = VT_BOOL; value.boolVal = VARIANT_FALSE;
    require(classify_uia_keyboard_focusable(S_OK, value) == false, "uia-native.keyboard-negative-default-never-authorizes-focus");
    value.boolVal = VARIANT_TRUE;
    require(classify_uia_keyboard_focusable(S_OK, value) == true, "uia-native.keyboard-positive-boolean-required");
    for (const auto status : {E_FAIL, E_ACCESSDENIED, E_UNEXPECTED})
      require(!classify_uia_keyboard_focusable(status, value), "uia-native.keyboard-query-failure-not-defaulted");
    for (const auto kind : {VT_EMPTY, VT_NULL, VT_UNKNOWN, VT_I4, VT_BSTR}) {
      value.vt = static_cast<VARTYPE>(kind); require(!classify_uia_keyboard_focusable(S_OK, value), "uia-native.keyboard-malformed-type-not-defaulted");
    }
    value.vt = VT_BOOL; value.boolVal = 1;
    require(!classify_uia_keyboard_focusable(S_OK, value), "uia-native.keyboard-noncanonical-boolean-not-positive");
  });
  test([] {
    require(classify_uia_pattern_support(S_OK, true) == true, "uia-native.typed-pattern-positive-interface");
    require(classify_uia_pattern_support(UIA_E_NOTSUPPORTED, false) == false, "uia-native.typed-pattern-documented-negative-capability");
    for (const auto status : std::array<HRESULT, 6>{S_FALSE, E_FAIL, E_NOINTERFACE, E_ACCESSDENIED, static_cast<HRESULT>(UIA_E_ELEMENTNOTAVAILABLE), static_cast<HRESULT>(UIA_E_TIMEOUT)})
      for (const bool present : {false, true}) require(!classify_uia_pattern_support(status, present), "uia-native.typed-pattern-unknown-outcomes-refused");
    require(classify_uia_pattern_support(S_OK, false) == false, "uia-native.typed-pattern-successful-null-is-documented-absence");
    require(!classify_uia_pattern_support(UIA_E_NOTSUPPORTED, true), "uia-native.typed-pattern-contradictory-outcomes-refused");
  });
  test([] {
    const auto absent = classify_uia_pattern_support(S_OK, false), present = classify_uia_pattern_support(S_OK, true);
    require(absent.has_value() && present.has_value(), "uia-native.typed-pattern-proof-required-before-password-classification");
    for (const int type : {50000, 50011, 50032}) {
      require(classify_uia_password(type, {}, *absent, *absent) == false, "uia-native.documented-pattern-absence-permits-only-nontext-password-fallback");
      require(!classify_uia_password(type, {}, *present, *absent) && !classify_uia_password(type, {}, *absent, *present) &&
          !classify_uia_password(type, {}, *present, *present), "uia-native.either-present-pattern-blocks-missing-password-fallback");
    }
    for (const int type : {50004, 50025, 50030, 59999})
      require(!classify_uia_password(type, {}, *absent, *absent), "uia-native.typed-pattern-absence-cannot-unlock-text-or-custom-password");
    Fixture fixture; fixture.state.value_pattern = *present; fixture.state.text_pattern = *present;
    fixture.state.read_only = false; fixture.state.text_read_only = true; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; });
    require(!observer.focused(fixture.window).security.editable(), "uia-native.pattern-fallback-preserves-readonly-conflicts");
    fixture.state.text_read_only.reset();
    require(!observer.focused(fixture.window).security.editable() && fixture.values == 0 && fixture.names == 0,
        "uia-native.pattern-fallback-preserves-unknown-readonly-without-content-reads");
  });
  test([] { require(sanitize_uia(L"abc\n\r\txyz\u202e\u200b") == L"abcxyz", "uia-native.control-bidi-stripping"); });
  test([] { require(sanitize_uia(std::wstring(600, L'a')).size() == 500 && sanitize_uia(L"abcd", 2) == L"ab", "uia-native.string-cap"); });
  test([] {
    const std::wstring astral{wchar_t(0xd83d), wchar_t(0xde00)};
    require(sanitize_uia(astral, 1).empty() && sanitize_uia(astral, 2) == astral && sanitize_uia(std::wstring{wchar_t(0xd800), L'x', wchar_t(0xdc00)}) == L"x", "uia-native.scalar-boundary");
  });
  test([] {
    Fixture fixture; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; }); const auto actual = observer.focused(fixture.window);
    require(actual.root == fixture.root && actual.element == fixture.element && !actual.security.password && actual.security.editable() && observer.fresh(actual), "uia-native.real-security-seam");
    require(fixture.names == 0 && fixture.values == 0 && fixture.roots == 1 && fixture.focus == 1, "uia-native.focus-no-content-reads");
  });
  test([] {
    Fixture fixture; fixture.state.password = true; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; }); const auto actual = observer.focused(fixture.window);
    require(actual.security.password && fixture.values == 0 && fixture.names == 0, "uia-native.secure-input-observation-never-reads-value");
  });
  test([] {
    Fixture fixture; fixture.state.read_only = true; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; });
    require(!observer.focused(fixture.window).security.editable(), "uia-native.readonly-never-inferred-editable");
    fixture.state.value_pattern = false; fixture.state.read_only.reset(); require(!observer.focused(fixture.window).security.editable(), "uia-native.unsupported-value-pattern");
  });
  test([] {
    Fixture fixture; fixture.member = false; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; });
    refusal([&] { static_cast<void>(observer.focused(fixture.window)); }); require(fixture.names == 0 && fixture.values == 0, "uia-native.foreign-root-no-content");
  });
  test([] {
    Fixture fixture; fixture.state.pid = 202; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; });
    refusal([&] { static_cast<void>(observer.focused(fixture.window)); }); require(fixture.names == 0 && fixture.values == 0, "uia-native.foreign-pid-no-content");
  });
  test([] {
    Fixture fixture; fixture.state.focused = false; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; }); refusal([&] { static_cast<void>(observer.focused(fixture.window)); });
  });
  test([] {
    Fixture fixture; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; }); const auto actual = observer.pointer(fixture.window, POINT{15, 15});
    require(actual.element == fixture.element && fixture.points == 1 && fixture.names == 0 && fixture.values == 0, "uia-native.app-scoped-point-no-content");
  });
  test([] {
    Fixture fixture; fixture.state.bounds = WindowsRect{20, 20, 50, 20}; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; }); refusal([&] { static_cast<void>(observer.pointer(fixture.window, POINT{15, 15})); });
  });
  test([] {
    Fixture fixture; fixture.on_membership = [&] { fixture.clock += 60; }; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; }); const auto actual = observer.focused(fixture.window);
    require(actual.observed_at_ms == 160 && observer.fresh(actual), "uia-native-security-after-slow-membership");
  });
  test([] {
    Fixture fixture; fixture.on_security = [&] { fixture.clock += 60; }; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; }); const auto actual = observer.focused(fixture.window);
    require(actual.observed_at_ms == 100 && !observer.fresh(actual, 1000), "uia-native-security-clock-start-not-renewed-after-query");
  });
  test([] {
    Fixture fixture; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; }); const auto actual = observer.focused(fixture.window);
    fixture.clock = 99; require(!observer.fresh(actual), "uia-native-clock-rollback-fails-closed"); fixture.clock = 151; require(!observer.fresh(actual), "uia-native-freshness-upper-bound");
  });
  test([] {
    Fixture fixture; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; }); const auto first = observer.focused(fixture.window); auto next = first;
    require(observer.same(first, next), "uia-native.actual-element-equality"); fixture.equal = false; require(!observer.same(first, next), "uia-native-runtime-id-alone-no-equality");
    fixture.equal = true; next.security.password = true; require(!observer.same(first, next), "uia-native-secure-transition-changes-target");
    next = first; next.window.owner.process.creation_time += 1; require(!observer.same(first, next), "uia-native-process-replacement-changes-target");
  });
  test([] { Fixture fixture; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; }); observer.close(); require(fixture.closed == 1, "uia-native-owned-backend-close"); });
  test([] {
    require(classify_uia_password(50000, {}, false, false) == false && classify_uia_password(50011, {}, false, false) == false,
        "uia-native.documented-nontext-unsupported-password");
    for (const int type : {50004, 50025, 50030, 59999}) require(!classify_uia_password(type, {}, false, false), "uia-native.edit-custom-document-unknown-password-refused");
    require(!classify_uia_password(50000, {}, true, false) && !classify_uia_password(50000, {}, false, true), "uia-native.nontext-pattern-needs-explicit-password");
    require(classify_uia_password(50004, false, true, false) == false && classify_uia_password(50000, true, false, false) == true,
        "uia-native.explicit-password-bool-authoritative");
  });
  test([] {
    Fixture fixture; fixture.state.value_pattern = false; fixture.state.read_only.reset(); fixture.state.control_type = 50030; fixture.state.role = L"Document";
    fixture.state.text_pattern = true; fixture.state.text_read_only = false; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; });
    auto actual = observer.focused(fixture.window); require(actual.security.editable() && !actual.security.value_pattern && fixture.values == 0 && fixture.names == 0,
        "uia-native.rich-text-editable-without-reading-text");
    fixture.state.text_read_only.reset(); require(!observer.focused(fixture.window).security.editable(), "uia-native.unknown-mixed-text-readonly-refused");
    fixture.state.text_read_only = true; require(!observer.focused(fixture.window).security.editable(), "uia-native.text-readonly-refused");
  });
  test([] {
    Fixture fixture; fixture.state.text_pattern = true; fixture.state.text_read_only = false; WindowsUiaObserver observer(fixture.backend, [&] { return fixture.clock; });
    const auto first = observer.focused(fixture.window); require(first.security.editable(), "uia-native.both-patterns-positive-readonly-proof");
    fixture.state.read_only = true; const auto changed = observer.focused(fixture.window);
    require(!changed.security.editable() && !observer.same(first, changed), "uia-native.pattern-readonly-conflict-and-drift");
    fixture.state.read_only = false; fixture.state.text_read_only.reset(); require(!observer.focused(fixture.window).security.editable(), "uia-native.both-patterns-require-complete-proof");
  });
  return groups;
}
}
