/** 这一阶段没有实盘通道。界面和测试都读这个常量，避免再做出下单入口。 */
export const LIVE_TRADING = Object.freeze({
  realOrders: false,
  testnetOrders: false,
  asksForApiKeys: false,
});
