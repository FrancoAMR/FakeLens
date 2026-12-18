# FakeLens — Notebooks de investigación

Material complementario del artículo IEEE IMRAD. Autor del proyecto: Franco Antonio Matos Ramos (UNMSM). Notebooks en español, ejecutables con Python/Jupyter o Google Colab.

## Qué contienen y qué se verificó

| Notebook | Evidencia incluida | Estado |
|---|---|---|
| 01_ISOT_Exploratory_Analysis.ipynb | Conteos del reporte ISOT archivado y gráfico | Modo archivado ejecutado; cálculos de texto requieren CSV |
| 02_ISOT_Model_Training.ipynb | Funciones y pipeline del script original | Ruta de entrenamiento nueva verificada con fixture sintético interno; ISOT real no reentrenado |
| 03_ISOT_Model_Evaluation.ipynb | Métricas archivadas y matriz binaria reconstruida y contrastada con precisión, recall, F1 y accuracy | Modo archivado ejecutado; modo de predicciones nuevas probado con fixture interno |
| 04_FactCheck_Insights_Analysis.ipynb | Conteos, hashes, cobertura y comparación de IDs CSV/JSON | Ejecutado íntegramente sobre los tres archivos reales del proyecto |

Los fixtures y sus resultados NO están incluidos. Las métricas archivadas pertenecen al entrenamiento documentado en el repositorio, no a una ejecución nueva. La salida agregada del notebook 04 está en `reports/factcheck-insights-audit.json`. La igualdad de identificadores no significa equivalencia de todos los campos.

## Preparación local

1. Extrae este ZIP en una carpeta. Instala Python 3.11 o superior y crea un entorno virtual.
2. Instala las dependencias: `python -m pip install -r requirements.txt`.
3. Si dispones de los datos autorizados, crea esta estructura (los datos brutos NO están incluidos):

```
notebooks/
  01_ISOT_Exploratory_Analysis.ipynb
  02_ISOT_Model_Training.ipynb
  03_ISOT_Model_Evaluation.ipynb
  04_FactCheck_Insights_Analysis.ipynb
  data/
    isot/
      True.csv
      Fake.csv
    fact-check-insights/
      raw/
        fact_check_insights.json
        claim_review.csv
        media_review.csv
  reports/
```

También puedes definir las variables de entorno `FAKELENS_ISOT_DIR` y `FAKELENS_FCI_DIR` con la ruta absoluta de los datos, y `FAKELENS_RESULTS_DIR` para una carpeta de resultados. Los notebooks toleran los nombres prefijados de Fact-Check Insights. Ejecuta desde la carpeta de los notebooks.

4. Ejecuta `jupyter lab` y abre los notebooks en orden 01, 02, 03 y luego 04. El 03 consume las predicciones de 02 si existen, o usa el reporte archivado. El 04 es independiente.
5. En Google Colab, abre cada .ipynb, copia los datos autorizados a las carpetas indicadas o ajusta las variables de entorno en una celda anterior a la de configuración. Mantén la misma carpeta de resultados entre 02 y 03; si usas sesiones distintas, conserva las salidas. El JSON de Fact-Check Insights requiere varios GB de RAM.
6. Los resultados nuevos se escriben en `results/` por defecto, sin sobrescribir los archivos del repositorio. No necesitas claves Groq o Tavily. Opcionalmente activa SAVE_MODEL en 02 para un modelo local. Evita cargar modelos joblib no confiables.

## Fuentes y reproducibilidad

- Repositorio fijado: https://github.com/FrancoAMR/FakeLens/tree/ebbe7cdb926d823c9554289ffaeed63a7e513647
- Entrenamiento: `backend/app/train_isot.py`; reporte original: `backend/reports/isot-metrics.json` (copia incluida).
- Rutas ISOT descritas por README: `backend/data/isot/True.csv` y `backend/data/isot/Fake.csv`. Las cabeceras fueron comprobadas en el repositorio; aquí no se dispuso del contenido completo. El dataset se puede obtener desde una copia autorizada del proyecto o su fuente original.
- Ahmed, Traore y Saad (2017), DOI: https://doi.org/10.1007/978-3-319-69155-8_9
- Fact-Check Insights: https://www.factcheckinsights.org/guide
- Entorno usado para comprobar notebooks: Python 3.12.16, pandas 2.2.3, scikit-learn 1.8.0, matplotlib 3.10.8, joblib 1.5.3. No conocemos las versiones exactas del entrenamiento original.
- Antes de redistribuir corpus, modelos o datos derivados, verificar licencias y permisos. El ZIP contiene solo código, métricas agregadas y documentación.

## Límites

ISOT es binario y en inglés: no representa verificación factual, publicaciones recientes de X, español, la clase insuficiente, ni el sistema multimodal. Fact-Check Insights es una fuente candidata, no un corpus final etiquetado de texto-imagen. Las comparaciones A/B/C definitivas todavía están pendientes. La auditoría no verifica la accesibilidad de URL ni descarga imágenes.
