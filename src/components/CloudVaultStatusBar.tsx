import React from "react";
import { User } from "firebase/auth";
import {
  Cloud,
  CloudOff,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import { CloudSyncStatus } from "../lib/cloudSync";

interface CloudVaultStatusBarProps {
  authReady: boolean;
  user: User | null;
  syncing: boolean;
  syncStatus: CloudSyncStatus;
  syncError: string | null;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onSyncNow: () => Promise<void>;
}

export const CloudVaultStatusBar: React.FC<CloudVaultStatusBarProps> = ({
  authReady,
  user,
  syncing,
  syncStatus,
  syncError,
  onSignIn,
  onSignOut,
  onSyncNow,
}) => {
  if (!authReady) {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[13px] font-medium text-slate-600">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span className="hidden sm:inline">Connecting Cloud Vault...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void onSignIn()}
          title="Sign in with Google to permanently save all added events, sponsors, and speakers in Cloud Firestore across every future update"
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-[13px] font-semibold text-amber-900 hover:bg-amber-100 transition-colors cursor-pointer whitespace-nowrap"
        >
          <CloudOff className="h-3.5 w-3.5 text-amber-700" />
          <LogIn className="h-3.5 w-3.5 text-amber-700" />
          <span>Sign In to Save Permanently</span>
        </button>
      </div>
    );
  }

  const totalSaved =
    syncStatus.eventsBackedUp +
    syncStatus.sponsorsBackedUp +
    syncStatus.speakersBackedUp +
    syncStatus.newsProspectsBackedUp +
    syncStatus.solutionProvidersBackedUp;

  return (
    <div className="flex items-center gap-2">
      <div
        title={
          syncError
            ? syncError
            : `Permanent Cloud Vault (${user.email || user.displayName}): ${syncStatus.eventsBackedUp} events · ${syncStatus.sponsorsBackedUp} sponsors · ${syncStatus.speakersBackedUp} speakers · ${syncStatus.newsProspectsBackedUp} news prospects · ${syncStatus.solutionProvidersBackedUp} solution providers stored safely in Firestore`
        }
        className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[13px] font-semibold whitespace-nowrap ${
          syncError
            ? "border-rose-200 bg-rose-50 text-rose-800"
            : "border-emerald-200 bg-emerald-50 text-emerald-900"
        }`}
      >
        {syncing ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-700 shrink-0" />
        ) : syncError ? (
          <AlertCircle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
        ) : (
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700 shrink-0" />
        )}
        <Cloud className="h-3.5 w-3.5 shrink-0 hidden sm:inline" />
        <span className="hidden md:inline">
          {syncing
            ? "Syncing Cloud Vault..."
            : syncError
              ? "Sync Retry Needed"
              : totalSaved > 0
                ? `Cloud Saved (${syncStatus.eventsBackedUp}E · ${syncStatus.sponsorsBackedUp}Sp · ${syncStatus.speakersBackedUp}Sk · ${syncStatus.newsProspectsBackedUp}N · ${syncStatus.solutionProvidersBackedUp}P)`
                : "Cloud Vault Active"}
        </span>
      </div>

      <button
        type="button"
        onClick={() => void onSyncNow()}
        disabled={syncing}
        title="Sync local additions to Cloud Vault now"
        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[13px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />
        <span className="hidden xl:inline">Sync</span>
      </button>

      <button
        type="button"
        onClick={() => void onSignOut()}
        title={`Signed in as ${user.email || user.displayName || "Google User"} — click to sign out`}
        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
      >
        <LogOut className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
