package app.modelhub;

import org.json.*;

/** A reply belongs to the prompt whose rpcId started it. Do not surface reasoning or tool data. */
final class ComputerReply {
    static JSONObject from(JSONObject page,String job)throws JSONException{
        JSONArray rows=page.getJSONArray("records");
        boolean matched=false,done=false;
        int turn=-1;
        String state="等待电脑接收",reply="";
        for(int i=0;i<rows.length();i++){
            JSONObject event=rows.getJSONObject(i).optJSONObject("event");
            if(event==null)continue;
            String type=event.optString("type");
            JSONObject data=event.optJSONObject("data");
            if(data==null)continue;
            if("user/message".equals(type)){
                JSONObject source=data.optJSONObject("source");
                if(source==null||!source.has("rpcId"))continue;
                if(job.equals(source.optString("rpcId"))){
                    matched=true;state="电脑正在执行";turn=-1;reply="";
                }else if(matched)break;
                continue;
            }
            if(!matched)continue;
            if(type.equals("turn/start"))turn=data.optInt("turn",-1);
            if(turn>=0&&data.optInt("turn",turn)!=turn)continue;
            if(type.equals("assistant/message")){
                JSONObject message=data.optJSONObject("message");
                JSONArray parts=message==null?null:message.optJSONArray("content");
                StringBuilder text=new StringBuilder();
                for(int k=0;parts!=null && k<parts.length();k++){
                    JSONObject part=parts.optJSONObject(k);
                    if(part!=null && "text".equals(part.optString("type")))text.append(part.optString("text"));
                }
                if(text.length()>0)reply=text.substring(0,Math.min(8000,text.length()));
            }
            if(type.equals("turn/end")){
                done=true;
                JSONObject reason=data.optJSONObject("reason");
                String code=reason==null?data.optString("reason"):reason.optString("type",reason.optString("kind"));
                state=code.contains("abort")?"电脑已停止":code.contains("error")?"电脑任务失败":"电脑任务已结束";
                break;
            }
        }
        if(!matched && page.optBoolean("hasMore"))state="任务较长，请在电脑端核对进度";
        return new JSONObject().put("done",done).put("state",state).put("text",reply);
    }
}
