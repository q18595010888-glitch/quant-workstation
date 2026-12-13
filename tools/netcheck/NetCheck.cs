// Windows .NET Framework 4.8. No credentials or app configuration are read.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Net.WebSockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

class NetCheck {
    const string Title = "量化工作台  ·  网络诊断 1.0";
    static readonly string[][] Https = {
        new[]{"国内对照","https://cloud.tencent.com/",""},
        new[]{"币安永续","https://fapi.binance.com/fapi/v1/time","serverTime"},
        new[]{"币安现货","https://api.binance.com/api/v3/time","serverTime"},
        new[]{"OKX","https://www.okx.com/api/v5/public/time","ts"},
        new[]{"Bybit","https://api.bybit.com/v5/market/time","time"},
        new[]{"Coinbase","https://api.exchange.coinbase.com/time","epoch"}
    };
    // Same public feeds as the research engine, limited to BTC.
    static readonly string[][] Streams = {
        new[]{"永续盘口","wss://fstream.binance.com/public/stream?streams=btcusdt@depth5","","depthUpdate","\"b\":[","\"a\":["},
        new[]{"永续成交","wss://fstream.binance.com/market/stream?streams=btcusdt@aggTrade","","aggTrade","\"p\":","\"q\":"},
        new[]{"币安现货","wss://stream.binance.com:443/stream?streams=btcusdt@depth5","","lastUpdateId","\"bids\":[","\"asks\":["},
        new[]{"OKX","wss://ws.okx.com:8443/ws/v5/public","{\"op\":\"subscribe\",\"args\":[{\"channel\":\"books5\",\"instId\":\"BTC-USDT\"}]}","books5","\"bids\":[","\"asks\":["},
        new[]{"Bybit","wss://stream.bybit.com/v5/public/spot","{\"op\":\"subscribe\",\"args\":[\"orderbook.1.BTCUSDT\"]}","orderbook.1.BTCUSDT","\"b\":[","\"a\":["},
        new[]{"Coinbase","wss://ws-feed.exchange.coinbase.com","{\"type\":\"subscribe\",\"product_ids\":[\"BTC-USD\"],\"channels\":[\"ticker\"]}","\"type\":\"ticker\"","best_bid","best_ask"}
    };
    static long Now(){return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();}
    static string Reason(Exception e) {
        for(Exception x=e;x!=null;x=x.InnerException) {
            if(x is OperationCanceledException || x is TimeoutException)return "超时";
            if(x is System.Security.Authentication.AuthenticationException)return "TLS 证书或握手失败";
            if(x is SocketException)return "套接字 "+((SocketException)x).SocketErrorCode;
            if(x is WebException)return "网络 "+((WebException)x).Status;
        }
        return e.GetBaseException().GetType().Name;
    }
    static async Task<string> DnsTest(string host) {
        var watch=Stopwatch.StartNew();
        try {
            var t=Dns.GetHostAddressesAsync(host);
            if(await Task.WhenAny(t,Task.Delay(5000))!=t)return host+"  解析超时";
            var ips=await t;
            return host+"  IPv4 × "+ips.Count(i=>i.AddressFamily==AddressFamily.InterNetwork)
                +"   IPv6 × "+ips.Count(i=>i.AddressFamily==AddressFamily.InterNetworkV6)+"   "+watch.ElapsedMilliseconds+" ms";
        } catch(Exception ex){return host+"  "+Reason(ex);}
    }
    static long ServerTime(string json,string field) {
        var m=Regex.Match(json,"\""+field+"\"\\s*:\\s*\"?([0-9]+(?:\\.[0-9]+)?)");
        if(!m.Success)return 0;
        double v;
        if(!double.TryParse(m.Groups[1].Value,System.Globalization.NumberStyles.AllowDecimalPoint,
            System.Globalization.CultureInfo.InvariantCulture,out v))return 0;
        if(field=="epoch")v*=1000;
        return v>1500000000000 && v<4102444800000 ? (long)v : 0;
    }
    static string Times(List<long> rtts) {
        if(rtts.Count==0)return "";
        var delta=rtts.Zip(rtts.Skip(1),(a,b)=>Math.Abs(a-b)).ToArray();
        return "  往返 "+string.Join("/",rtts)+" ms"+(delta.Length>0?"  抖动 "+Math.Round(delta.Average())+" ms":"");
    }
    class Result {
        public bool Ok;
        public string Line;
        public Result(bool ok,string line){ Ok=ok;Line=line; }
    }
    static async Task<Result> HttpTest(string[] row) {
        var rtts=new List<long>();
        var offsets=new List<long>();
        string status="";
        bool control=row[2]=="";
        int count=control?1:5;
        using(var client=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false,UseCookies=false,
            AutomaticDecompression=DecompressionMethods.GZip|DecompressionMethods.Deflate})){
            client.Timeout=TimeSpan.FromSeconds(6);
            client.MaxResponseContentBufferSize=2*1024*1024;
            client.DefaultRequestHeaders.TryAddWithoutValidation("Cache-Control","no-cache");
            client.DefaultRequestHeaders.UserAgent.ParseAdd("QuantWorkstation-NetCheck/1.0");
            for(int i=0;i<count;i++){
                try{
                    long start=Now();
                    var w=Stopwatch.StartNew();
                    using(var res=await client.GetAsync(row[1])){
                        long t=w.ElapsedMilliseconds;
                        status="HTTP "+(int)res.StatusCode;
                        if(!res.IsSuccessStatusCode && !(control && (int)res.StatusCode/100==3))break;
                        if(!control) {
                            long server=ServerTime(await res.Content.ReadAsStringAsync(),row[2]);
                            if(server==0){status+=" 未取得有效时间字段";break;}
                            offsets.Add(server-start-t/2);
                        }
                        rtts.Add(t);
                    }
                    if(i+1<count)await Task.Delay(350);
                }catch(Exception e){status=Reason(e);break;}
            }
        }
        string offset="";
        if(offsets.Count>0) {
            var best=rtts.IndexOf(rtts.Min());
            offset="  时差 "+offsets[best].ToString("+0;-0;0")+" ms（约 ±"+(rtts.Min()+1)/2+" ms）";
        }
        return new Result(rtts.Count==count,row[0]+"  "+new Uri(row[1]).Host+"  "+rtts.Count+"/"+count+"  "+status+Times(rtts)+offset);
    }
    static bool IsMarket(string[] row,string msg){
        string value=Regex.Replace(msg,@"\s+","");
        return row.Skip(3).All(x=>value.Contains(x));
    }
    static async Task<Result> SocketTest(string[] row) {
        var u=new Uri(row[1]);
        string name=row[0]+"  "+u.Host+":"+u.Port+"  ";
        string stage="握手";
        var watch=Stopwatch.StartNew();
        try {
            using(var ws=new ClientWebSocket())
            using(var cancel=new CancellationTokenSource(14000)){
                ws.Options.Proxy=WebRequest.DefaultWebProxy;
                var ct=cancel.Token;
                await ws.ConnectAsync(u,ct);
                name+="握手 "+watch.ElapsedMilliseconds+" ms  ";
                stage="订阅";
                if(row[2]!="")await ws.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(row[2])),WebSocketMessageType.Text,true,ct);
                stage="等待行情";
                var buffer=new byte[65536];
                for(int i=0;i<30;i++){
                    int n=0;
                    WebSocketReceiveResult result;
                    do{
                        if(n>=buffer.Length)return new Result(false,name+"消息过大");
                        result=await ws.ReceiveAsync(new ArraySegment<byte>(buffer,n,buffer.Length-n),ct);
                        if(result.MessageType==WebSocketMessageType.Close)return new Result(false,name+"对端关闭 "+result.CloseStatus);
                        n+=result.Count;
                    }while(!result.EndOfMessage);
                    string msg=Encoding.UTF8.GetString(buffer,0,n);
                    if(IsMarket(row,msg))return new Result(true,name+"首条行情 "+watch.ElapsedMilliseconds+" ms");
                    if(msg.Contains("\"error\"")||msg.Contains("\"success\":false"))return new Result(false,name+"订阅报错");
                }
                return new Result(false,name+"未识别行情");
            }
        }catch(Exception e){return new Result(false,name+stage+" "+Reason(e));}
    }
    static async Task<string> Run(Action<string> show) {
        var report=new StringBuilder();
        Action<string> log=line=>{report.AppendLine(line);show(line);};
        log(Title+"    "+DateTimeOffset.Now.ToString("yyyy-MM-dd HH:mm:ss zzz"));
        log("仅测试公开服务，使用系统网络设置，不加载工作台手动代理。");
        log("\r\n01  DNS 解析 · 数量不代表解析结果正确");
        var hosts=Https.Concat(Streams).Select(x=>new Uri(x[1]).Host).Distinct().ToArray();
        foreach(var x in await Task.WhenAll(hosts.Select(DnsTest)))log(x);
        log("\r\n02  HTTPS 与时钟 · 国内对照一次，交易所各五次，遇错误停止该组");
        var h=await Task.WhenAll(Https.Select(HttpTest));
        foreach(var x in h)log(x.Line);
        log("抖动取相邻往返耗时差的绝对值均值。时差取最快样本，正值表示交易所时间较快，半往返仅作误差参考。");
        log("\r\n03  WebSocket · 从连接开始计时，握手后须收到 BTC 行情");
        var s=await Task.WhenAll(Streams.Select(SocketTest));
        foreach(var x in s)log(x.Line);
        int rest=h.Skip(1).Count(x=>x.Ok),ws=s.Count(x=>x.Ok);
        log("\r\n04  结果    交易所时间接口完整通过 "+rest+"/5    行情通道 "+ws+"/6");
        if(!h[0].Ok)log("国内对照未通过。请先核实服务器常规联网、DNS 和系统代理。");
        if(h[0].Ok && rest==0 && ws==0)log("国内对照可达，交易所测试均未完整通过。优先核查服务器出口和服务可用范围，不能仅据此确定阻断原因。");
        if(!h[1].Ok)log("币安永续时间接口未完整通过。工作台可能无法校时，请暂停策略测试。");
        if(!s[0].Ok || !s[1].Ok)log("币安永续盘口或成交缺失，暂不评估策略表现。");
        if(ws<6 && rest>0)log("部分 HTTPS 可达，实时通道仍有失败。检查具体域名、出站端口和握手阶段。");
        if(ws==6 && rest==5)log("本次已取得六路行情。若软件仍异常，请对比工作台代理设置和网络日志。");
        log("短测只反映当前机器和时段。HTTP 状态码表示已收到响应。报告不含 IP、账户、密钥或响应正文。");
        return report.ToString();
    }
    static string Save(string dir,string report) {
        var path=Path.Combine(dir,"Quant-NetCheck-"+DateTime.Now.ToString("yyyyMMdd-HHmmss-fff")+".txt");
        File.WriteAllText(path,report,new UTF8Encoding(true));
        return path;
    }
    static bool SelfTest(){
        return ServerTime("{\"ts\":\"1700000000000\"}","ts")==1700000000000L &&
            ServerTime("{\"epoch\":1700000000.125}","epoch")==1700000000125L &&
            ServerTime("<html>error</html>","time")==0 &&
            !IsMarket(Streams[4],"{\"success\":true}") &&
            IsMarket(Streams[5],"{\"type\":\"ticker\",\"best_bid\":1,\"best_ask\":2}") &&
            Times(new List<long>{20,40,30}).Contains("15 ms");
    }
    [STAThread]
    static int Main(string[] args){
        ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
        if(args.Contains("--self-test"))return SelfTest()?0:1;
        if(args.Contains("--report")){
            try{Save(Environment.CurrentDirectory,Run(x=>{}).GetAwaiter().GetResult());return 0;}
            catch{return 1;}
        }
        Application.EnableVisualStyles();
        var form=new Form{Text=Title,Width=980,Height=690,StartPosition=FormStartPosition.CenterScreen,
            Font=new Font("Microsoft YaHei UI",10)};
        var box=new TextBox{Multiline=true,Dock=DockStyle.Fill,ReadOnly=true,ScrollBars=ScrollBars.Vertical,
            BackColor=Color.FromArgb(17,25,35),ForeColor=Color.White,BorderStyle=BorderStyle.None};
        var label=new Label{Text="正在检测公开行情，请稍候…",Dock=DockStyle.Top,Height=48,
            TextAlign=ContentAlignment.MiddleLeft,ForeColor=Color.Navy};
        var open=new Button{Text="打开报告",Enabled=false,Dock=DockStyle.Bottom,Height=44};
        form.Controls.Add(box);form.Controls.Add(label);form.Controls.Add(open);
        form.Shown+=async (sender,e)=>{
            try {
                var report=await Run(x=>box.AppendText(x+Environment.NewLine));
                var path=Save(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),report);
                label.Text="已完成 · 报告已保存到桌面    "+Path.GetFileName(path);
                open.Click+=(o,a)=>Process.Start("notepad.exe","\""+path+"\"");
                open.Enabled=true;
            }catch(Exception err){label.Text="检测或保存失败 · "+Reason(err)+"    可直接复制下方内容";}
        };
        Application.Run(form);
        return 0;
    }
}
