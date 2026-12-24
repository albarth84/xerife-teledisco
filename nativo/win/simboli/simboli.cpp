// Simboli in Esplora file per i file dell'unità: solo su Telegram, anche su questo computer, in caricamento.
// Il motore scrive la situazione in simboli.txt (il percorso è in HKCU\Software\T-Disk, valore "Simboli"):
//   prima riga la radice (T:\), poi "L percorso" (anche qui) o "E percorso" (in caricamento), in UTF-8.
// Gira dentro Esplora file: nessuna chiamata lenta, nessuna eccezione che esce, mai letture dell'unità.
#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <windows.h>
#include <objbase.h>
#include <shlobj.h>
#include <new>
#include <string>
#include <unordered_map>

static HMODULE g_dll;
static LONG g_vivi;

// l'indice è anche quello dell'icona nella DLL
enum Tipo { NUVOLA, QUI, INVIO };
// {3E9B6C10-5D2A-4B7E-9C41-7A1D0F52C8E0} e i due successivi
static const CLSID ID[3] = {
    {0x3e9b6c10, 0x5d2a, 0x4b7e, {0x9c, 0x41, 0x7a, 0x1d, 0x0f, 0x52, 0xc8, 0xe0}},
    {0x3e9b6c11, 0x5d2a, 0x4b7e, {0x9c, 0x41, 0x7a, 0x1d, 0x0f, 0x52, 0xc8, 0xe0}},
    {0x3e9b6c12, 0x5d2a, 0x4b7e, {0x9c, 0x41, 0x7a, 0x1d, 0x0f, 0x52, 0xc8, 0xe0}},
};

static std::wstring minuscolo(std::wstring s) { if (!s.empty()) CharLowerBuffW(&s[0], (DWORD)s.size()); return s; }

static class Situazione {
    SRWLOCK serratura = SRWLOCK_INIT;
    ULONGLONG visto = 0;
    FILETIME data{}; DWORD peso = 0;
    std::wstring radice;
    std::unordered_map<std::wstring, Tipo> voci;

    static std::wstring Percorso() {
        wchar_t b[1024]; DWORD n = sizeof b;
        return RegGetValueW(HKEY_CURRENT_USER, L"Software\\T-Disk", L"Simboli", RRF_RT_REG_SZ, nullptr, b, &n) == ERROR_SUCCESS ? b : L"";
    }
    void Leggi() {
        std::wstring p = Percorso(); WIN32_FILE_ATTRIBUTE_DATA a;
        if (p.empty() || !GetFileAttributesExW(p.c_str(), GetFileExInfoStandard, &a)) { radice.clear(); voci.clear(); data = {}; return; }
        if (!CompareFileTime(&a.ftLastWriteTime, &data) && a.nFileSizeLow == peso) return;
        // tutte le condivisioni: il motore deve poter sostituire il file mentre lo si legge
        HANDLE f = CreateFileW(p.c_str(), GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, nullptr, OPEN_EXISTING, 0, nullptr);
        if (f == INVALID_HANDLE_VALUE) return;
        struct Chiudi { HANDLE f; ~Chiudi() { CloseHandle(f); } } chiudi{f};
        std::string t; DWORD letti = 0; LARGE_INTEGER g{};
        if (!GetFileSizeEx(f, &g) || g.QuadPart > 64 * 1024 * 1024) return;
        t.resize((size_t)g.QuadPart);
        if (!t.empty() && (!ReadFile(f, &t[0], (DWORD)t.size(), &letti, nullptr) || letti != t.size())) return;
        std::wstring w((size_t)MultiByteToWideChar(CP_UTF8, 0, t.data(), (int)t.size(), nullptr, 0), L'\0');
        if (!w.empty()) MultiByteToWideChar(CP_UTF8, 0, t.data(), (int)t.size(), &w[0], (int)w.size());
        w = minuscolo(std::move(w));
        std::wstring r; std::unordered_map<std::wstring, Tipo> v; bool prima = true;
        for (size_t i = 0; i < w.size();) {
            size_t j = w.find(L'\n', i); if (j == std::wstring::npos) j = w.size();
            if (prima) { r = w.substr(i, j - i); prima = false; }
            else if (j - i > 2) v[w.substr(i + 2, j - i - 2)] = w[i] == L'e' ? INVIO : QUI;
            i = j + 1;
        }
        radice.swap(r); voci.swap(v); data = a.ftLastWriteTime; peso = a.nFileSizeLow;
    }
public:
    bool E(PCWSTR percorso, Tipo t) {
        ULONGLONG ora = GetTickCount64();
        AcquireSRWLockExclusive(&serratura);
        struct Lascia { SRWLOCK* s; ~Lascia() { ReleaseSRWLockExclusive(s); } } lascia{&serratura};
        if (!visto || ora - visto > 1000) { Leggi(); visto = ora; }
        size_t n = radice.size();
        // la radice stessa (l'icona dell'unità) resta senza simbolo
        if (!n || wcslen(percorso) <= n || CompareStringOrdinal(percorso, (int)n, radice.c_str(), (int)n, TRUE) != CSTR_EQUAL) return false;
        auto x = voci.find(minuscolo(percorso + n));
        return (x == voci.end() ? NUVOLA : x->second) == t;
    }
} g_situazione;

class Simbolo final : public IShellIconOverlayIdentifier {
    LONG n = 1; Tipo t;
public:
    explicit Simbolo(Tipo t) : t(t) { InterlockedIncrement(&g_vivi); }
    ~Simbolo() { InterlockedDecrement(&g_vivi); }
    IFACEMETHODIMP QueryInterface(REFIID r, void** p) override {
        if (!p) return E_POINTER;
        if (r == IID_IUnknown || r == IID_IShellIconOverlayIdentifier) { *p = static_cast<IShellIconOverlayIdentifier*>(this); AddRef(); return S_OK; }
        *p = nullptr; return E_NOINTERFACE;
    }
    IFACEMETHODIMP_(ULONG) AddRef() override { return InterlockedIncrement(&n); }
    IFACEMETHODIMP_(ULONG) Release() override { LONG k = InterlockedDecrement(&n); if (!k) delete this; return k; }
    IFACEMETHODIMP IsMemberOf(PCWSTR p, DWORD) override { try { return p && g_situazione.E(p, t) ? S_OK : S_FALSE; } catch (...) { return S_FALSE; } }
    IFACEMETHODIMP GetOverlayInfo(PWSTR f, int max, int* i, DWORD* come) override {
        if (!f || !i || !come) return E_POINTER;
        DWORD k = GetModuleFileNameW(g_dll, f, max); if (!k || k >= (DWORD)max) return E_FAIL;
        *i = t; *come = ISIOI_ICONFILE | ISIOI_ICONINDEX; return S_OK;
    }
    IFACEMETHODIMP GetPriority(int* p) override { if (!p) return E_POINTER; *p = 0; return S_OK; }
};

class Fabbrica final : public IClassFactory {
    LONG n = 1; Tipo t;
public:
    explicit Fabbrica(Tipo t) : t(t) { InterlockedIncrement(&g_vivi); }
    ~Fabbrica() { InterlockedDecrement(&g_vivi); }
    IFACEMETHODIMP QueryInterface(REFIID r, void** p) override {
        if (!p) return E_POINTER;
        if (r == IID_IUnknown || r == IID_IClassFactory) { *p = static_cast<IClassFactory*>(this); AddRef(); return S_OK; }
        *p = nullptr; return E_NOINTERFACE;
    }
    IFACEMETHODIMP_(ULONG) AddRef() override { return InterlockedIncrement(&n); }
    IFACEMETHODIMP_(ULONG) Release() override { LONG k = InterlockedDecrement(&n); if (!k) delete this; return k; }
    IFACEMETHODIMP CreateInstance(IUnknown* fuori, REFIID r, void** p) override {
        if (!p) return E_POINTER; *p = nullptr;
        if (fuori) return CLASS_E_NOAGGREGATION;
        auto* s = new (std::nothrow) Simbolo(t); if (!s) return E_OUTOFMEMORY;
        HRESULT h = s->QueryInterface(r, p); s->Release(); return h;
    }
    IFACEMETHODIMP LockServer(BOOL si) override { if (si) InterlockedIncrement(&g_vivi); else InterlockedDecrement(&g_vivi); return S_OK; }
};

STDAPI DllGetClassObject(REFCLSID c, REFIID r, void** p) {
    if (!p) return E_POINTER; *p = nullptr;
    for (int i = 0; i < 3; i++) if (c == ID[i]) {
        auto* f = new (std::nothrow) Fabbrica((Tipo)i); if (!f) return E_OUTOFMEMORY;
        HRESULT h = f->QueryInterface(r, p); f->Release(); return h;
    }
    return CLASS_E_CLASSNOTAVAILABLE;
}
STDAPI DllCanUnloadNow() { return g_vivi ? S_FALSE : S_OK; }
BOOL APIENTRY DllMain(HMODULE m, DWORD perche, LPVOID) { if (perche == DLL_PROCESS_ATTACH) { g_dll = m; DisableThreadLibraryCalls(m); } return TRUE; }
