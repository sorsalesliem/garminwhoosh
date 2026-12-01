import Toybox.Application;
import Toybox.Application.Properties;
import Toybox.Application.Storage;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

class GarminWhooshView extends WatchUi.View {
    private var _statusLine as String = "Ready to sync";
    private var _detailLine as String = "Press START";
    private var _isSyncing as Boolean = false;
    private var _statusColor as Number = Graphics.COLOR_GREEN;

    function initialize() {
        View.initialize();
        refreshFromSettings();
    }

    function refreshFromSettings() as Void {
        var token = Properties.getValue("watchSyncToken");
        if (token == null || (token instanceof String && token.length() == 0)) {
            _statusLine = "Token missing";
            _detailLine = "Set in Connect IQ";
            _statusColor = Graphics.COLOR_ORANGE;
            return;
        }

        var lastMsg = Storage.getValue("lastSyncMsg");
        var lastTime = Storage.getValue("lastSyncTime");
        if (lastMsg instanceof String && lastMsg.length() > 0) {
            _statusLine = lastMsg;
            if (lastTime instanceof String && lastTime.length() > 0) {
                _detailLine = "Last: " + lastTime;
            } else {
                _detailLine = "Press START";
            }
            _statusColor = Graphics.COLOR_GREEN;
        } else {
            _statusLine = "Ready to sync";
            _detailLine = "Press START";
            _statusColor = Graphics.COLOR_BLUE;
        }
    }

    function setSyncState(syncing as Boolean, status as String, detail as String, color as Number) as Void {
        _isSyncing = syncing;
        _statusLine = status;
        _detailLine = detail;
        _statusColor = color;
        WatchUi.requestUpdate();
    }

    function isSyncing() as Boolean {
        return _isSyncing;
    }

    function onUpdate(dc as Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;

        // Dark background
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.clear();

        // Top accent arc
        dc.setColor(Graphics.COLOR_BLUE, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(4);
        dc.drawArc(cx, h / 2, (w < h ? w : h) / 2 - 4, Graphics.ARC_CLOCKWISE, 140, 40);

        // App Title
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(
            cx,
            (h * 0.22).toNumber(),
            Graphics.FONT_SMALL,
            "GarminWhoosh",
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER
        );

        // Primary Status
        dc.setColor(_statusColor, Graphics.COLOR_TRANSPARENT);
        dc.drawText(
            cx,
            (h * 0.48).toNumber(),
            Graphics.FONT_MEDIUM,
            _statusLine,
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER
        );

        // Secondary Detail
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(
            cx,
            (h * 0.67).toNumber(),
            Graphics.FONT_XTINY,
            _detailLine,
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER
        );

        // Bottom Hint
        var hint = _isSyncing ? "Checking MyWhoosh..." : "START: Sync Now";
        var settings = System.getDeviceSettings();
        if (!settings.phoneConnected) {
            hint = "Phone disconnected";
            dc.setColor(Graphics.COLOR_RED, Graphics.COLOR_TRANSPARENT);
        } else {
            dc.setColor(Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
        }
        dc.drawText(
            cx,
            (h * 0.84).toNumber(),
            Graphics.FONT_XTINY,
            hint,
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER
        );
    }
}
