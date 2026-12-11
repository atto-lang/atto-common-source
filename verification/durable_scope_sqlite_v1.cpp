// Executable Linux/SQLite host reference for durable scope reservation.
// Not a production allocator: assumes trusted local database and filesystem,
// explicitly provisioned storage, and no rollback of committed database bytes.
#include <sqlite3.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <unistd.h>
#include <algorithm>
#include <cerrno>
#include <cstdint>
#include <iostream>
#include <limits>
#include <memory>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

namespace {
using I = sqlite3_int64;
constexpr I max_scope = std::numeric_limits<I>::max();
void require(bool value, const char* message) {
    if (!value) throw std::runtime_error(message);
}
using Handle = std::unique_ptr<sqlite3, decltype(&sqlite3_close_v2)>;
using Statement = std::unique_ptr<sqlite3_stmt, decltype(&sqlite3_finalize)>;

class Db {
    Handle handle_{nullptr, sqlite3_close_v2};
public:
    explicit Db(const std::string& path, bool create = false) {
        sqlite3* raw = nullptr;
        const int rc = sqlite3_open_v2(path.c_str(), &raw,
            SQLITE_OPEN_READWRITE | (create ? SQLITE_OPEN_CREATE : 0), nullptr);
        handle_.reset(raw);
        require(rc == SQLITE_OK, "database open failed");
        require(sqlite3_busy_timeout(handle_.get(), 15000) == SQLITE_OK, "busy timeout");
        exec("PRAGMA synchronous=FULL;");
        require(integer("PRAGMA synchronous;") == 2, "synchronous not FULL");
        if (create) exec("PRAGMA journal_mode=WAL;");
        auto s = prepare("PRAGMA journal_mode;");
        require(sqlite3_step(s.get()) == SQLITE_ROW, "journal mode missing");
        const auto* mode = sqlite3_column_text(s.get(), 0);
        require(mode && std::string(reinterpret_cast<const char*>(mode)) == "wal", "not WAL");
        require(sqlite3_step(s.get()) == SQLITE_DONE, "extra journal rows");
    }
    sqlite3* get() { return handle_.get(); }
    void exec(const char* sql) {
        const int rc = sqlite3_exec(get(), sql, nullptr, nullptr, nullptr);
        if (rc != SQLITE_OK) throw std::runtime_error(sqlite3_errmsg(get()));
    }
    Statement prepare(const char* sql) {
        sqlite3_stmt* raw = nullptr;
        const int rc = sqlite3_prepare_v2(get(), sql, -1, &raw, nullptr);
        Statement s(raw, sqlite3_finalize);
        require(rc == SQLITE_OK, "prepare failed");
        return s;
    }
    I integer(const char* sql) {
        auto s = prepare(sql);
        require(sqlite3_step(s.get()) == SQLITE_ROW, "missing authoritative row");
        require(sqlite3_column_type(s.get(), 0) == SQLITE_INTEGER, "invalid counter type");
        const I value = sqlite3_column_int64(s.get(), 0);
        require(sqlite3_step(s.get()) == SQLITE_DONE, "extra authoritative rows");
        return value;
    }
    I high() {
        const I value = integer("SELECT high FROM scope WHERE id=1;");
        require(value >= 0, "negative counter");
        return value;
    }
};

// Provisioning is explicit and test-only; ordinary recovery NEVER creates a DB.
void initialize(const std::string& path, bool near_limit = false) {
    Db db(path, true);
    db.exec("BEGIN IMMEDIATE;");
    db.exec("CREATE TABLE scope(id INTEGER PRIMARY KEY CHECK(id=1),"
            "high INTEGER NOT NULL CHECK(typeof(high)='integer' AND high>=0));");
    db.exec(near_limit ? "INSERT INTO scope VALUES(1,9223372036854775806);"
                       : "INSERT INTO scope VALUES(1,0);");
    db.exec("COMMIT;");
}

enum class Fault { none, before_commit, after_commit };
std::optional<I> reserve(const std::string& path, std::optional<I> expected,
                         Fault fault = Fault::none) {
    Db db(path);
    db.exec("BEGIN IMMEDIATE;");
    const I previous = db.high();
    if ((expected && *expected != previous) || previous == max_scope) {
        db.exec("ROLLBACK;");
        return std::nullopt;
    }
    const I next = previous + 1;
    {
        auto s = db.prepare("UPDATE scope SET high=?1 WHERE id=1 AND high=?2;");
        require(sqlite3_bind_int64(s.get(), 1, next) == SQLITE_OK, "bind next");
        require(sqlite3_bind_int64(s.get(), 2, previous) == SQLITE_OK, "bind previous");
        require(sqlite3_step(s.get()) == SQLITE_DONE, "update failed");
        require(sqlite3_changes(db.get()) == 1, "CAS failed");
    }
    // Abrupt process termination: no SQLite close, rollback or C++ destructors.
    if (fault == Fault::before_commit) _exit(71);
    db.exec("COMMIT;");
    if (fault == Fault::after_commit) _exit(72);
    return next; // Receipt only after durable COMMIT success.
}

void wait_code(pid_t pid, int expected) {
    int status = 0;
    pid_t r;
    do { r = waitpid(pid, &status, 0); } while (r < 0 && errno == EINTR);
    require(r == pid && WIFEXITED(status) && WEXITSTATUS(status) == expected, "child failed");
}
void crash_at(const std::string& path, Fault fault, int code) {
    const pid_t pid = fork();
    require(pid >= 0, "fork failed");
    if (pid == 0) {
        try { (void)reserve(path, std::nullopt, fault); }
        catch (...) { _exit(90); }
        _exit(91);
    }
    wait_code(pid, code);
}
void expect_value(const std::optional<I>& value, I wanted) {
    require(value && *value == wanted, "unexpected receipt");
}
I read_high(const std::string& path) { Db db(path); return db.high(); }
void concurrent(const std::string& path, I start) {
    constexpr int workers = 4, per_worker = 32;
    int fds[2];
    require(pipe(fds) == 0, "pipe failed");
    std::vector<pid_t> children;
    for (int w = 0; w < workers; ++w) {
        const pid_t pid = fork();
        require(pid >= 0, "fork failed");
        if (pid == 0) {
            close(fds[0]);
            try {
                for (int j = 0; j < per_worker; ++j) {
                    const auto value = reserve(path, std::nullopt);
                    require(value.has_value(), "missing receipt");
                    ssize_t n;
                    do { n = write(fds[1], &*value, sizeof(I)); } while (n < 0 && errno == EINTR);
                    require(n == static_cast<ssize_t>(sizeof(I)), "receipt write");
                }
            } catch (...) { _exit(92); }
            close(fds[1]);
            _exit(0);
        }
        children.push_back(pid);
    }
    close(fds[1]);
    std::vector<I> receipts;
    for (;;) {
        I value = 0;
        std::size_t used = 0;
        while (used < sizeof(value)) {
            const ssize_t n = read(fds[0], reinterpret_cast<char*>(&value) + used, sizeof(value)-used);
            if (n < 0 && errno == EINTR) continue;
            require(n >= 0, "receipt read");
            if (n == 0) break;
            used += static_cast<std::size_t>(n);
        }
        if (used == 0) break;
        require(used == sizeof(value), "partial receipt");
        receipts.push_back(value);
    }
    close(fds[0]);
    for (const auto pid : children) wait_code(pid, 0);
    require(receipts.size() == static_cast<std::size_t>(workers * per_worker), "receipt count");
    std::sort(receipts.begin(), receipts.end());
    for (std::size_t i = 0; i < receipts.size(); ++i)
        require(receipts[i] == start + static_cast<I>(i) + 1, "duplicate or missing scope");
    require(read_high(path) == start + workers * per_worker, "wrong durable high water");
}
template<class F> void rejected(F f) {
    try { f(); } catch (const std::exception&) { return; }
    throw std::runtime_error("missing authority admitted");
}
}

int main(int argc, char** argv) {
    require(argc == 2, "use a fresh scratch directory");
    const std::string dir = argv[1];
    const auto path = dir + "/scope.db";
    rejected([&]{ (void)reserve(path, std::nullopt); });
    initialize(path);
    crash_at(path, Fault::before_commit, 71);
    require(read_high(path) == 0, "uncommitted reservation survived");
    crash_at(path, Fault::after_commit, 72);
    require(read_high(path) == 1, "committed lost receipt reused");
    require(!reserve(path, 0), "stale CAS admitted");
    require(read_high(path) == 1, "stale CAS mutated counter");
    expect_value(reserve(path, 1), 2);
    concurrent(path, 2);
    expect_value(reserve(path, 130), 131);
    const auto limit = dir + "/limit.db";
    initialize(limit, true);
    expect_value(reserve(limit, max_scope-1), max_scope);
    require(!reserve(limit, max_scope), "counter wrapped");
    require(read_high(limit) == max_scope, "exhaustion changed counter");
    const auto broken = dir + "/broken.db";
    initialize(broken);
    { Db db(broken); db.exec("DELETE FROM scope;"); }
    rejected([&]{ (void)reserve(broken, std::nullopt); });
    std::cout << "DURABLE_SCOPE_SQLITE_PASS concurrent=128 crash_before=1 lost_ack=1 stale_cas=1 exhausted=1 missing_authority=2\n";
}
