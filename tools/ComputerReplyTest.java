package app.modelhub;
import org.json.*;

/** Simulates DSH session/page without starting or connecting to a real host. */
public final class ComputerReplyTest {
    private static JSONObject record(String type,String json){
        return new JSONObject().put("event",new JSONObject().put("type",type).put("data",new JSONObject(json)));
    }
    static void require(boolean ok){if(!ok)throw new AssertionError();}
    public static void main(String[] args)throws Exception{
        JSONArray events=new JSONArray()
            .put(record("user/message","{source:{rpcId:'previous'}}"))
            .put(record("turn/end","{turn:7}"))
            .put(record("user/message","{source:{rpcId:'job'}}"))
            .put(record("turn/start","{turn:8}"))
            .put(record("assistant/message","{turn:7,message:{content:[{type:'text',text:'old'}]}}"))
            .put(record("assistant/message","{turn:8,message:{content:[{type:'reasoning',text:'detail'},{type:'text',text:'4'},{type:'text',text:'6'}]}}"));
        JSONObject page=new JSONObject().put("records",events);
        JSONObject running=ComputerReply.from(page,"job");
        require(!running.getBoolean("done") && running.getString("text").equals("46"));
        events.put(record("turn/end","{turn:8,reason:{type:'abort'}}"))
            .put(record("user/message","{source:{rpcId:'next'}}"))
            .put(record("assistant/message","{message:{content:[{type:'text',text:'other'}]}}"))
            .put(record("turn/end","{reason:{type:'error'}}"));
        JSONObject ended=ComputerReply.from(page,"job");
        require(ended.getBoolean("done") && ended.getString("text").equals("46"));
        require(ended.getString("state").equals("电脑已停止"));
        require(ComputerReply.from(page,"next").getString("state").equals("电脑任务失败"));
        require(ComputerReply.from(page,"absent").getString("text").isEmpty());
        System.out.println("DSH prompt, turn and text isolation OK");
    }
}
