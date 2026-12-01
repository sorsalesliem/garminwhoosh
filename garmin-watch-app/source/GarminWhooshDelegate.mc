import Toybox.Application.Properties;
import Toybox.Application.Storage;
import Toybox.Attention;
import Toybox.Communications;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

class GarminWhooshDelegate extends WatchUi.BehaviorDelegate {
    private var _view as GarminWhooshView;

    function initialize(view as GarminWhooshView) {
        BehaviorDelegate.initialize();
        _view = view;
    }

    function onSelect() as Boolean {
        triggerSync();
        return true;
    }

    function triggerSync() as Void {
        if (_view.isSyncing()) {
            return;
        }

        var deviceSettings = System.getDeviceSettings();
        if (!deviceSettings.phoneConnected) {
            _view.setSyncState(false, "No Phone Link", "Connect Garmin app", Graphics.COLOR_RED);
            return;
        }

        var token = Properties.getValue("watchSyncToken");
        if (token == null || !(token instanceof String) || token.length() == 0) {
            _view.setSyncState(false, "Token Missing", "Set in Connect IQ", Graphics.COLOR_ORANGE);
            return;
        }

        var endpoint = Properties.getValue("syncEndpoint");
        if (endpoint == null || !(endpoint instanceof String) || endpoint.length() == 0) {
            endpoint = "https://psttxpqsfiycpwiiuajz.supabase.co/functions/v1/sync-worker";
        }

        _view.setSyncState(true, "Syncing...", "Checking MyWhoosh", Graphics.COLOR_BLUE);

        var options = {
            :method => Communications.HTTP_REQUEST_METHOD_POST,
            :headers => {
                "Content-Type" => Communications.REQUEST_CONTENT_TYPE_JSON,
                "x-watch-token" => token
            },
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
        };

        Communications.makeWebRequest(
            endpoint,
            { "trigger" => "watch" },
            options,
            method(:onSyncResponse)
        );
    }

    function onSyncResponse(responseCode as Number, data as Dictionary or String or Null) as Void {
        var now = System.getClockTime();
        var timeStr = now.hour.format("%02d") + ":" + now.min.format("%02d");

        if (responseCode == 200 && data instanceof Dictionary) {
            var synced = data.get("synced");
            var msg = data.get("message");
            var displayMsg = "Synced!";
            if (msg instanceof String && msg.length() > 0) {
                displayMsg = msg;
            } else if (synced instanceof Number) {
                displayMsg = synced > 0 ? (synced.toString() + " new ride(s)") : "Up to date";
            }

            Storage.setValue("lastSyncMsg", displayMsg);
            Storage.setValue("lastSyncTime", timeStr);
            _view.setSyncState(false, displayMsg, "Checked at " + timeStr, Graphics.COLOR_GREEN);
            buzz(60, 150);
            return;
        }

        var errText = "HTTP " + responseCode.toString();
        if (responseCode == 401) {
            errText = "Invalid token";
        } else if (responseCode < 0) {
            errText = "Network error";
        } else if (data instanceof Dictionary) {
            var apiErr = data.get("error");
            if (apiErr instanceof String && apiErr.length() > 0) {
                errText = apiErr.substring(0, apiErr.length() > 22 ? 22 : apiErr.length());
            }
        }

        _view.setSyncState(false, "Sync Failed", errText, Graphics.COLOR_RED);
        buzz(80, 300);
    }

    private function buzz(dutyCycle as Number, lengthMs as Number) as Void {
        if (Attention has :vibrate) {
            var vibeData = [new Attention.VibeProfile(dutyCycle, lengthMs)];
            Attention.vibrate(vibeData);
        }
    }
}
