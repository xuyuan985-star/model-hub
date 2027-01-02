package app.modelhub.phone.a11y;

import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.RejectedExecutionException;
import java.util.function.Supplier;
import java.util.function.Consumer;

/**
 * At most one sibling ahead of the tree walker, from a private parent copy.
 * No queued requests. Results never cross an observation or grant.
 */
final class SiblingRead<T> implements AutoCloseable {
    private static final ThreadPoolExecutor pool = new ThreadPoolExecutor(
            0,2,8,TimeUnit.SECONDS,new SynchronousQueue<Runnable>(),r->{
                Thread worker=new Thread(r,"lingda-window-sibling");
                worker.setDaemon(true);
                return worker;
            });

    private final Consumer<T> recycle;
    private T value;
    private boolean done,closed;

    private SiblingRead(Consumer<T> recycle) { this.recycle=recycle; }

    // A rejected submission has not read any child, so its caller may use the
    // normal sequential path. A submitted but missing reply is a partial tree.
    static <T> SiblingRead<T> start(Supplier<T> read, Runnable releaseParent, Consumer<T> recycle) {
        SiblingRead<T> job=new SiblingRead<>(recycle);
        try {
            pool.execute(()->{
                T reply=null;
                try {
                    if (!job.discarded()) reply=read.get();
                } catch (RuntimeException gone) { /* unreadable child */ }
                finally {
                    try {releaseParent.run();}
                    finally {job.complete(reply);}
                }
            });
            return job;
        } catch (RejectedExecutionException busy) {
            releaseParent.run();
            return null;
        }
    }

    private synchronized boolean discarded() {return closed;}

    private synchronized void complete(T reply) {
        if (closed) {
            if (reply!=null) recycle.accept(reply);
            return;
        }
        value=reply;
        done=true;
        notifyAll();
    }

    synchronized T take(long remainingMs) {
        if (remainingMs<=0 || closed) return null;
        long deadline=System.nanoTime()+TimeUnit.MILLISECONDS.toNanos(remainingMs);
        try {
            while (!closed && !done) {
                long room=deadline-System.nanoTime();
                if (room<=0) return null;
                TimeUnit.NANOSECONDS.timedWait(this,room);
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return null;
        }
        if (closed || System.nanoTime()>=deadline) return null;
        T result=value;
        value=null;closed=true;
        return result;
    }

    @Override public synchronized void close() {
        closed=true;
        if (value!=null) recycle.accept(value);
        value=null;
        notifyAll();
    }
}
