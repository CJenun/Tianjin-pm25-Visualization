# 天津 PM2.5 时空交互可视化

实验五最终在线版将天津监测站地图、小时热力图、日均趋势和双站浓度对比集中在一个页面。下载仓库后，打开根目录的 [index.html](./index.html) 即可查看。详细街道底图需要联网，其余图表、区界、站点联动和包内道路可在本地加载。

## 页面操作

- 拖动地图或缩放，查看监测站的位置与浓度。点击站点筛选小时变化和日均趋势，或将站点加入双站对比。
- 点击左上角的日期范围并拖选日期，或用两侧箭头逐日平移当前区间。
- 点击热力图格子查看所在时段的数值。在日期视图中，地图会同步显示该小时的各站浓度。
- 在双站图中选择两站，点击日期展开当天的逐小时对比。差值带的厚度表示差值大小，颜色对应浓度较高的站点。

## 数据与来源

样本覆盖北京时间 2024 年 1 月 5 日至 14 日的 11 个天津监测站。页面使用 2626 条原始小时记录和 14 条趋势估算的补录值。浓度单位为 μg/m³。统计结果适用于这 10 天的样本。

- 小时监测数据来自中国空气质量历史数据存档，行政区界来自 GeoJSON.CN。 [空气质量历史数据](https://quotsoft.net/air/) · [天津区界数据](https://geojson.cn/api/china/1.5.3/120000.json)
- 联网底图使用 OpenFreeMap 的 Liberty 样式和 MapLibre GL JS。本地道路来自 OpenStreetMap，按 ODbL 许可提供。 [OpenFreeMap](https://openfreemap.org/) · [OpenStreetMap 数据许可](https://www.openstreetmap.org/copyright)
- 天津津湾广场夜景照片由马士雯拍摄，按 CC BY-SA 2.0 许可提供。 [照片及署名](https://commons.wikimedia.org/wiki/File:Jinwan_Plaza,_Haihe_River,_Tianjin.jpg)
