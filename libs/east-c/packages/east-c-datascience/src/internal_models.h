/*
 * Internal C++ train/predict entry points for base regressors (XGBoost,
 * LightGBM, GP) so `sklearn_regressor_chain` can compose them directly on
 * the portable blob wire formats without going through East IR.
 */
#ifndef EAST_DATASCIENCE_INTERNAL_MODELS_H
#define EAST_DATASCIENCE_INTERNAL_MODELS_H

#include "value_util.h"

#include <string>
#include <string_view>
#include <vector>

namespace east_ds
{

/* LightGBM raw regressor train/predict on portable E3LGB001 blobs. */
std::string lgbm_train_regressor_bytes(const Matrix &X, const std::vector<double> &y,
                                       EastValue *config, const char *fn);
std::vector<double> lgbm_predict_bytes(std::string_view blob_bytes, const Matrix &X,
                                       const char *fn);

/* XGBoost raw regressor train/predict on portable UBJSON blobs. */
std::string xgboost_train_regressor_bytes(const Matrix &X, const std::vector<double> &y,
                                          EastValue *config, const char *fn);
std::vector<double> xgboost_predict_bytes(std::string_view blob_bytes, const Matrix &X,
                                          const char *fn);

/* GP raw regressor train/predict on portable E3GPR001 blobs. */
std::string gp_train_bytes(const Matrix &X, const std::vector<double> &y, EastValue *config,
                           std::string *kernel_type_out, const char *fn);
std::vector<double> gp_predict_bytes(std::string_view blob_bytes, const Matrix &X,
                                     std::vector<double> *std_out, const char *fn);

} // namespace east_ds

#endif
