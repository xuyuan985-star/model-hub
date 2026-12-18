package app.modelhub;

import android.content.SharedPreferences;

import app.modelhub.phone.core.PhoneApprovalBook;
import app.modelhub.phone.core.PhoneTasks;

/** All persisted and live choices for one conversation change under the task lock.
 *  Never expose this class through the WebView. The native picker owns elevation.
 */
final class ConversationApprovals {
    private final PhoneTasks tasks;
    private final SharedPreferences prefs;

    ConversationApprovals(PhoneTasks tasks, SharedPreferences prefs) {
        this.tasks=tasks;
        this.prefs=prefs;
    }

    String mode(String id) {
        if (!PhoneApprovalBook.valid(id)) return "ask";
        synchronized (tasks) {
            String live=tasks.approvalFor(id);
            return live!=null ? live : saved(prefs,id);
        }
    }

    static String saved(SharedPreferences prefs,String id) {
        return PhoneApprovalBook.valid(id) && prefs.getBoolean(id,false) ? "full" : "ask";
    }

    boolean attach(String id,long owner) {
        if (!PhoneApprovalBook.valid(id)) return false;
        synchronized (tasks) {
            return tasks.attachConversation(id,owner,prefs.getBoolean(id,false),
                    thread -> prefs.edit().putBoolean(thread,true).apply());
        }
    }

    static void clear(SharedPreferences prefs,String id) {
        if (PhoneApprovalBook.valid(id)) prefs.edit().remove(id).remove(PhoneApprovalBook.slot(id)).apply();
    }

    // Task-only access expires with that owner. A late picker cannot grant it to the next task.
    boolean choose(String id,long owner,String choice) {
        if (!PhoneApprovalBook.valid(id)) return false;
        synchronized (tasks) {
            if ("task".equals(choice)) {
                if (!tasks.changeApproval(id,owner,choice)) return false;
            } else if ("ask".equals(choice) || "full".equals(choice)) {
                if (tasks.approvalFor(id)!=null && !tasks.changeApproval(id,owner,choice)) return false;
            } else return false;
            if ("full".equals(choice)) prefs.edit().putBoolean(id,true).apply();
            else clear(prefs,id);
            return true;
        }
    }

    // The caller has checked the named package, touch and Android permissions. A receipt
    // authorizes only its exact operation, identity, model and service on this thread.
    boolean receipt(String id,String kind,String target,String identity,String context,boolean remember) {
        if (!PhoneApprovalBook.valid(id)) return false;
        String hash=PhoneApprovalBook.fingerprint(kind,target,identity,context);
        if (hash==null) return false;
        synchronized(tasks) {
            if (!prefs.getBoolean(id,false)||!"full".equals(mode(id))) return false;
            String slot=PhoneApprovalBook.slot(id), stored=prefs.getString(slot,"");
            if (!remember) return PhoneApprovalBook.permits(true,stored,hash);
            if (prefs.edit().putString(slot,PhoneApprovalBook.remember(stored,hash)).commit()) return true;
            // A failed commit can still have changed Android's in-memory map.
            prefs.edit().remove(slot).apply();
            return false;
        }
    }
}
