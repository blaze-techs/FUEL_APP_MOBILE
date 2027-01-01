import { useFuel } from "@/react-app/context/FuelContext";
import { useStations } from "@/react-app/context/StationContext";
import { useAuth } from "@/react-app/context/AuthContext";
import { useTheme } from "@/react-app/context/ThemeContext";
import { COLOR_THEMES, CARD_STYLES } from "@/react-app/context/ThemeContext";
import { useLocation } from "@/react-app/context/LocationContext";
import { useTutorial } from "@/react-app/context/TutorialContext";
import LocationSelector from "@/react-app/components/LocationSelector";
import TabConfigModal from "@/react-app/components/TabConfigModal";
import ProfileDesignWizard from "@/react-app/components/ProfileDesignWizard";
import CompanyQrModal from "@/react-app/components/CompanyQrModal";
import Teleport from "@/react-app/components/ui/Teleport";
import SyncStatusIndicator from "@/react-app/components/SyncStatusIndicator";
import RoleSelector from "@/react-app/components/RoleSelector";
import QuickSearch from "@/react-app/components/QuickSearch";
import NotificationCenter from "@/react-app/components/NotificationCenter";
import { useNavigate } from "react-router";
import { lazy, Suspense, useState, useEffect, useRef } from "react";
import Modal from "@/react-app/components/ui/Modal";
import {
  migrateLegacyStationLogo,
  recoverLatestStationLogo,
  uploadStationLogo,
} from "@/react-app/lib/logo-storage-service";
import {
  navigateToTab,
  switchToTab,
} from "@/react-app/lib/mpesa-integration-service";
import HeaderMenu, {
  MenuHead,
  MenuItem,
  MenuLine,
  menuRow,
} from "@/react-app/components/header/HeaderMenu";
import { smallPicture } from "@/react-app/lib/public-picture";
import { useDocumentLogo } from "@/react-app/hooks/useDocumentLogo";
import { toastSuccess, toastError } from "@/react-app/lib/toast";
import {
  SUPPORT_CONTACT,
  mailtoHref,
} from "@/react-app/config/support-contact";
import {
  Check,
  Crown,
  Edit3,
  HelpCircle,
  Image,
  Layers,
  LayoutDashboard,
  Loader2,
  LogOut,
  Mail,
  Menu,
  Moon,
  Palette,
  Phone,
  Plus,
  QrCode,
  Settings,
  Sun,
  User,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

interface HeaderProps {
  onShowStations?: () => void;
  onShowCombined?: () => void;
  /** After a station was chosen, for a page that shows all of them. */
  onPickStation?: () => void;
}

// Personal account screen (name, username, email, password, phone, avatar).
// Lazy-loaded: only needed when a user opens "My Account".
const UserProfileSettings = lazy(
  () => import("@/react-app/components/UserProfileSettings"),
);

export default function Header({
  onShowStations,
  onShowCombined,
  onPickStation,
}: HeaderProps) {
  const { state, dispatch } = useFuel();
  const { user, logout } = useAuth();
  const { currentStation, stations, switchStation, updateStation } =
    useStations();
  const {
    resolvedTheme,
    toggleTheme,
    colorTheme,
    setColorTheme,
    cardStyle,
    setCardStyle,
  } = useTheme();
  const location = useLocation();
  const tutorial = useTutorial();
  const navigate = useNavigate();
  const [showMyAccount, setShowMyAccount] = useState(false);
  const [showQRCode, setShowQRCode] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [showTabConfig, setShowTabConfig] = useState(false);
  const [showProfileDesign, setShowProfileDesign] = useState(false);
  const [findStation, setFindStation] = useState("");
  const [logoPreview, setLogoPreview] = useState(state.companyData.logo || "");
  const [logoUploading, setLogoUploading] = useState(false);
  const [logoSourceIndex, setLogoSourceIndex] = useState(0);
  // Older uploads were saved under fuelpro_branding.logoUrl while the
  // application header only read companyData.logo. Keep all known sources in
  // priority order so a stale cloud URL does not hide a still-valid upload.
  const legacyBrandLogo = (() => {
    try {
      const saved = localStorage.getItem("fuelpro_branding");
      const parsed = saved ? JSON.parse(saved) : null;
      return typeof parsed?.logoUrl === "string" ? parsed.logoUrl.trim() : "";
    } catch {
      return "";
    }
  })();
  const logoSources = Array.from(
    new Set(
      [
        state.companyData.logo,
        logoPreview,
        legacyBrandLogo,
        "/fuelpro-logo.svg",
      ].filter((source): source is string => Boolean(source?.trim())),
    ),
  );
  const logoSrc =
    logoSources[Math.min(logoSourceIndex, logoSources.length - 1)] ||
    "/fuelpro-logo.svg";

  // Retry from the preferred source when the stored logo changes.
  useEffect(() => {
    setLogoSourceIndex(0);
  }, [state.companyData.logo, logoPreview, legacyBrandLogo]);

  const logoRecoveryAttempts = useRef(new Set<string>());
  useEffect(() => {
    if (!user?.id) return;
    const savedLogo = state.companyData.logo?.trim() || legacyBrandLogo;
    const isBrokenPrivateBucketUrl = Boolean(
      savedLogo?.includes("/storage/v1/object/public/fuelpro-files/"),
    );
    if (!isBrokenPrivateBucketUrl && savedLogo) return;

    const attemptKey = `${user.id}:${savedLogo || "missing-logo-url"}`;
    if (logoRecoveryAttempts.current.has(attemptKey)) return;
    logoRecoveryAttempts.current.add(attemptKey);

    const recovery = isBrokenPrivateBucketUrl
      ? migrateLegacyStationLogo(savedLogo!, user.id)
      : recoverLatestStationLogo(user.id);

    void recovery
      .then((publicUrl) => {
        if (!publicUrl) return;
        setLogoPreview(publicUrl);
        try {
          const stored = localStorage.getItem("fuelpro_branding");
          const parsed = stored ? JSON.parse(stored) : {};
          localStorage.setItem(
            "fuelpro_branding",
            JSON.stringify({ ...parsed, logoUrl: publicUrl }),
          );
        } catch {
          // Cloud-synced app state remains authoritative if local storage is unavailable.
        }
        dispatch({
          type: "SET_COMPANY_DATA",
          payload: { ...state.companyData, logo: publicUrl },
        });
      })
      .catch((error: unknown) => {
        console.error("FuelPro logo recovery failed", error);
      });
  }, [user?.id, state.companyData.logo, legacyBrandLogo, dispatch]);
  useEffect(() => {
    if (state.companyData.logo) setLogoPreview(state.companyData.logo);
  }, [state.companyData.logo]);

  const handleLogoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Show an instant local preview so the user gets feedback while uploading.
    const localPreview = URL.createObjectURL(file);
    setLogoPreview(localPreview);
    setLogoUploading(true);

    try {
      if (!user?.id) {
        throw new Error("You must be signed in to upload a logo.");
      }
      // Upload to Supabase Storage (cross-device) and store the public URL —
      // NOT a base64 blob — so the logo survives refresh and syncs to every
      // device signed into the same account.
      const { url } = await uploadStationLogo(
        file.type === "image/svg+xml" ? file : await smallPicture(file, 1000),
        user.id,
      );
      setLogoPreview(url);
      dispatch({
        type: "SET_COMPANY_DATA",
        payload: { ...state.companyData, logo: url },
      });
      if (currentStation) updateStation(currentStation.id, { logo: url });
      toastSuccess(
        "Logo saved. Documents and receipts use it without its background.",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("Logo upload failed:", msg);
      toastError(`Could not upload logo: ${msg}`);
      // Revert preview to whatever was previously persisted.
      setLogoPreview(state.companyData.logo || "");
    } finally {
      setLogoUploading(false);
      // Reset the input so the same file can be re-selected.
      if (e.target) e.target.value = "";
    }
  };

  const shownLogo = useDocumentLogo(logoSrc);
  const light = resolvedTheme !== "dark";
  const signedIn = user?.name || user?.email || "Account";
  const company = () => navigateToTab("settings", { subTab: "company" });

  /** The same tools in the menu of a wide screen and of a phone. */
  const tools: Array<{
    icon: LucideIcon;
    label: string;
    note?: string;
    run: () => void;
  }> = [
    {
      icon: User,
      label: "Design your profile",
      run: () => setShowProfileDesign(true),
    },
    {
      icon: light ? Moon : Sun,
      label: light ? "Dark mode" : "Light mode",
      run: toggleTheme,
    },
    {
      icon: LayoutDashboard,
      label: "Layout and tabs",
      run: () => setShowTabConfig(true),
    },
    { icon: QrCode, label: "Company QR code", run: () => setShowQRCode(true) },
    {
      icon: HelpCircle,
      label: "Replay the tutorial",
      run: () => tutorial.startTutorial("basic"),
    },
    {
      icon: Settings,
      label: "All settings",
      run: () => switchToTab("settings"),
    },
  ];

  const themes = (
    <div className="grid grid-cols-2 gap-1.5 px-3 pb-1">
      {COLOR_THEMES.map((t) => {
        const on = colorTheme === t.id;
        return (
          <button
            key={t.id}
            type="button"
            aria-pressed={on}
            onClick={() => setColorTheme(t.id)}
            className={`flex min-h-10 items-center gap-2 rounded-lg border p-1.5 text-left text-xs text-gray-900 dark:text-white ${
              on
                ? "fp-accent-ring border-transparent"
                : "border-gray-200 hover:border-gray-400 dark:border-white/10 dark:hover:border-white/30"
            }`}
          >
            <span
              className="h-5 w-5 shrink-0 rounded-full border border-black/10"
              style={{
                background: `linear-gradient(135deg, ${t.tintHex} 0%, ${t.primaryHex} 100%)`,
              }}
            />
            <span className="min-w-0 flex-1 truncate" title={t.name}>
              {t.name}
            </span>
            {on && <Check size={13} className="shrink-0" />}
          </button>
        );
      })}
    </div>
  );
  const cards = (
    <div className="flex gap-1.5 px-3 pb-2">
      {CARD_STYLES.map((c) => (
        <button
          key={c.id}
          type="button"
          aria-pressed={cardStyle === c.id}
          onClick={() => setCardStyle(c.id)}
          title={c.description}
          className={`min-h-10 flex-1 rounded-lg border px-2 text-xs ${
            cardStyle === c.id
              ? "border-amber-500 bg-amber-500/10 font-semibold text-amber-800 dark:text-amber-300"
              : "border-gray-200 text-gray-700 dark:border-white/10 dark:text-gray-300"
          }`}
        >
          {c.name}
        </button>
      ))}
    </div>
  );
  const logoPicker = (done: () => void) => (
    <label
      className={`${menuRow} cursor-pointer focus-within:bg-gray-100 dark:focus-within:bg-white/10`}
    >
      {logoUploading ? (
        <Loader2 size={16} className="animate-spin" />
      ) : (
        <Image size={16} className="text-gray-500" />
      )}
      <span className="min-w-0 flex-1">
        {logoUploading ? "Uploading the logo…" : "Upload a logo"}
        <span className="block truncate text-xs text-gray-600 dark:text-gray-400">
          Its background is taken out on documents
        </span>
      </span>
      <input
        type="file"
        data-intake="off"
        accept="image/*"
        aria-label="Upload a logo"
        disabled={logoUploading}
        onChange={(e) => {
          void handleLogoChange(e);
          done();
        }}
        className="sr-only"
      />
    </label>
  );
  const word = findStation.trim().toLowerCase();
  const stationRows = (done: () => void) => (
    <>
      <MenuHead>Stations</MenuHead>
      {stations.length > 6 && (
        <div className="px-3 pb-1">
          <input
            type="search"
            value={findStation}
            onChange={(e) => setFindStation(e.target.value)}
            placeholder="Find a station"
            aria-label="Find a station"
            className="h-10 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-gray-900 dark:border-white/20 dark:bg-white/5 dark:text-white"
          />
        </div>
      )}
      {stations
        .filter((s) =>
          `${s.name} ${s.location} ${s.code}`.toLowerCase().includes(word),
        )
        .map((s) => {
          const on = currentStation?.id === s.id;
          return (
            <button
              key={s.id}
              type="button"
              aria-current={on || undefined}
              onClick={() => {
                if (!on) switchStation(s.id);
                onPickStation?.();
                setFindStation("");
                done();
              }}
              className={`${menuRow} ${on ? "bg-amber-500/10" : ""}`}
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-amber-600 text-xs font-bold text-white">
                {s.logo ? (
                  <img
                    src={s.logo}
                    alt=""
                    className="h-full w-full bg-white object-contain"
                  />
                ) : (
                  s.name.charAt(0).toUpperCase()
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{s.name}</span>
                {s.location && s.location !== "Auto-detected" && (
                  <span className="block truncate text-xs text-gray-600 dark:text-gray-400">
                    {s.location}
                  </span>
                )}
              </span>
              {on && (
                <Check
                  size={16}
                  className="shrink-0 text-amber-700 dark:text-amber-300"
                />
              )}
            </button>
          );
        })}
      <MenuLine />
      {onShowCombined && stations.length > 1 && (
        <MenuItem
          icon={Layers}
          label="All stations together"
          onClick={() => {
            onShowCombined();
            done();
          }}
        />
      )}
      {onShowStations && (
        <MenuItem
          icon={Plus}
          label="Add or manage stations"
          onClick={() => {
            onShowStations();
            done();
          }}
        />
      )}
    </>
  );
  const accountRows = (done: () => void) => (
    <>
      <MenuItem
        icon={User}
        label="My account"
        note="Name, email, password and photo"
        onClick={() => {
          setShowMyAccount(true);
          done();
        }}
      />
      <MenuItem
        icon={Edit3}
        label="Company details"
        note="What invoices and receipts print"
        onClick={() => {
          company();
          done();
        }}
      />
      <MenuItem
        icon={Crown}
        label="Admin Console"
        onClick={() => {
          navigate("/founder");
          done();
        }}
      />
      <MenuLine />
      {SUPPORT_CONTACT.tel && (
        <MenuItem
          icon={Phone}
          label="Call support"
          note={SUPPORT_CONTACT.phone}
          href={SUPPORT_CONTACT.tel}
          onClick={done}
        />
      )}
      <MenuItem
        icon={Mail}
        label="Email support"
        note={SUPPORT_CONTACT.email}
        href={mailtoHref("FuelPro Support Request")}
        onClick={done}
      />
      <MenuLine />
      <MenuItem
        icon={LogOut}
        label="Sign out"
        danger
        onClick={() => {
          done();
          logout();
        }}
      />
    </>
  );
  const grey =
    "bg-gray-100 px-2.5 text-gray-700 hover:bg-gray-200 dark:bg-white/5 dark:text-gray-200 dark:hover:bg-white/10";
  const initial = (
    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-amber-600 text-[11px] font-bold text-white">
      {signedIn.charAt(0).toUpperCase()}
    </span>
  );

  return (
    <header className="sticky top-0 z-40 border-b border-gray-200 bg-white text-gray-900 shadow-sm dark:border-white/10 dark:bg-slate-900 dark:text-white">
      <div className="container mx-auto flex items-center justify-between gap-2 px-2 py-1.5 sm:px-4 sm:py-2 lg:gap-3">
        <button
          type="button"
          onClick={() => switchToTab("dashboard")}
          title="To the dashboard"
          className="flex min-w-0 items-center gap-2.5 rounded-lg text-left"
        >
          <img
            src={shownLogo?.url || logoSrc}
            alt=""
            onError={() =>
              setLogoSourceIndex((n) => Math.min(n + 1, logoSources.length - 1))
            }
            className="h-10 w-10 shrink-0 rounded-lg bg-white object-contain p-0.5"
          />
          <span className="min-w-0 md:max-w-40 xl:max-w-60">
            <span
              role="heading"
              aria-level={1}
              className="block truncate font-serif text-base font-bold leading-tight"
            >
              {currentStation?.name || state.companyData.name || "FuelPro"}
            </span>
            <span className="block truncate text-xs leading-tight text-gray-600 dark:text-gray-400">
              {currentStation?.location &&
              currentStation.location !== "Auto-detected"
                ? currentStation.location
                : "Fuel Station Management"}
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <div className="hidden xl:block">
            <LocationSelector compact />
          </div>
          <div className="hidden md:block">
            <HeaderMenu
              label="Choose a station"
              side="left"
              width="w-72"
              className="border border-amber-500/40 bg-amber-500/10 px-2.5 text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
              button={
                <>
                  <Layers size={14} className="shrink-0" />
                  <span className="max-w-28 truncate">
                    {currentStation?.name || "Stations"}
                  </span>
                </>
              }
            >
              {stationRows}
            </HeaderMenu>
          </div>
          <div className="hidden md:block">
            <SyncStatusIndicator
              countryCode={location.currentCountry.id}
              compact
            />
          </div>
          <div className="hidden md:block">
            <QuickSearch />
          </div>
          <NotificationCenter />
          <div className="hidden md:block">
            <HeaderMenu
              label="Customize"
              width="w-72"
              className={grey}
              button={
                <>
                  <Palette size={15} />
                  <span className="hidden xl:inline">Customize</span>
                </>
              }
            >
              {(done) => (
                <>
                  <MenuHead>Colours</MenuHead>
                  {themes}
                  <MenuHead>Cards</MenuHead>
                  {cards}
                  <MenuLine />
                  {logoPicker(done)}
                  {tools.map((t) => (
                    <MenuItem
                      key={t.label}
                      icon={t.icon}
                      label={t.label}
                      onClick={() => {
                        t.run();
                        done();
                      }}
                    />
                  ))}
                </>
              )}
            </HeaderMenu>
          </div>
          <div className="hidden xl:block">
            <RoleSelector />
          </div>
          <div className="hidden md:block">
            <HeaderMenu
              label="Account"
              width="w-72"
              className={grey}
              button={
                <>
                  {initial}
                  <span className="hidden max-w-24 truncate xl:inline">
                    {signedIn}
                  </span>
                </>
              }
            >
              {(done) => (
                <>
                  <div className="border-b border-gray-200 px-3 py-2 dark:border-white/10">
                    <p className="truncate text-sm font-semibold text-gray-900 dark:text-white">
                      {signedIn}
                    </p>
                    <p className="truncate text-xs text-gray-600 dark:text-gray-400">
                      {user?.email}
                    </p>
                  </div>
                  {accountRows(done)}
                </>
              )}
            </HeaderMenu>
          </div>
          <button
            type="button"
            onClick={() => setShowMobileMenu((v) => !v)}
            aria-label={showMobileMenu ? "Close the menu" : "Open the menu"}
            aria-expanded={showMobileMenu}
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-gray-100 text-gray-700 dark:bg-white/10 dark:text-gray-200 md:hidden"
          >
            {showMobileMenu ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </div>

      {showMobileMenu && (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            className="fixed inset-0 top-14 z-[55] cursor-default bg-black/40 md:hidden"
            onClick={() => setShowMobileMenu(false)}
          />
          <div className="absolute inset-x-0 top-full z-[60] max-h-[calc(100dvh-8rem)] overflow-y-auto overscroll-contain border-t border-gray-200 bg-white pb-3 shadow-2xl dark:border-white/10 dark:bg-gray-800 md:hidden">
            {(() => {
              const done = () => setShowMobileMenu(false);
              return (
                <>
                  <div className="flex items-center gap-2.5 px-3 pt-3">
                    {initial}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">
                        {signedIn}
                      </span>
                      <span className="block truncate text-xs text-gray-600 dark:text-gray-400">
                        {user?.email}
                      </span>
                    </span>
                    <SyncStatusIndicator
                      countryCode={location.currentCountry.id}
                      compact
                    />
                  </div>
                  {stationRows(done)}
                  <MenuLine />
                  <MenuHead>Colours</MenuHead>
                  {themes}
                  <MenuHead>Cards</MenuHead>
                  {cards}
                  {logoPicker(done)}
                  {tools.map((t) => (
                    <MenuItem
                      key={t.label}
                      icon={t.icon}
                      label={t.label}
                      onClick={() => {
                        t.run();
                        done();
                      }}
                    />
                  ))}
                  <MenuLine />
                  {accountRows(done)}
                </>
              );
            })()}
          </div>
        </>
      )}

      <Teleport>
        <ProfileDesignWizard
          open={showProfileDesign}
          onClose={() => setShowProfileDesign(false)}
        />
      </Teleport>

      {/* QR Code Modal — secure, shareable, revocable station-access QR.
          Rendered through Teleport so the `fixed inset-0` overlay is NOT
          trapped inside <header> (a positioned ancestor bounds `position:
          fixed` to its own box — "hidden above the header"). */}
      {showQRCode && (
        <Teleport>
          <CompanyQrModal
            stationName={
              currentStation?.name || state.companyData.name || "Station"
            }
            companyName={state.companyData.name || "FuelPro"}
            onClose={() => setShowQRCode(false)}
          />
        </Teleport>
      )}

      {/* My Account — personal profile, email, password and avatar. Available
          to every signed-in user (unlike Settings, which is admin-gated). */}
      {showMyAccount && (
        <Modal
          label="My Account"
          onClose={() => setShowMyAccount(false)}
          className="bg-white dark:bg-gray-900 rounded-2xl max-w-3xl w-full shadow-2xl border border-gray-200 dark:border-gray-700"
        >
          <div className="sticky top-0 z-10 flex items-center justify-between px-6 py-3 bg-white/95 dark:bg-gray-900/95 backdrop-blur border-b border-gray-200 dark:border-white/10">
            <h2 className="text-sm font-semibold text-gray-900 dark:text-white">
              My Account
            </h2>
            <button
              type="button"
              onClick={() => setShowMyAccount(false)}
              aria-label="Close My Account"
              className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-100 dark:hover:bg-white/10 transition-colors"
            >
              <X size={16} />
            </button>
          </div>
          <Suspense
            fallback={
              <div className="p-10 text-center text-sm text-gray-500">
                Loading…
              </div>
            }
          >
            <UserProfileSettings />
          </Suspense>
        </Modal>
      )}

      {/* TABS Config Modal — same teleport treatment. */}
      {showTabConfig && (
        <Teleport>
          <TabConfigModal onClose={() => setShowTabConfig(false)} />
        </Teleport>
      )}
    </header>
  );
}
