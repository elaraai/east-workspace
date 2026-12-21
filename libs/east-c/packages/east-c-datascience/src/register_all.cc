/*
 * The C surface: each family's registration, and the library versions.
 */
#include <east_datascience/east_datascience.h>

#include <string>

#ifndef EAST_DATASCIENCE_VERSION
#define EAST_DATASCIENCE_VERSION "unknown"
#endif
#ifndef EAST_DATASCIENCE_ORTOOLS_VERSION
#define EAST_DATASCIENCE_ORTOOLS_VERSION "unknown"
#endif
#ifndef EAST_DATASCIENCE_XGBOOST_VERSION
#define EAST_DATASCIENCE_XGBOOST_VERSION "unknown"
#endif
#ifndef EAST_DATASCIENCE_LIGHTGBM_VERSION
#define EAST_DATASCIENCE_LIGHTGBM_VERSION "unknown"
#endif
#ifndef EAST_DATASCIENCE_NOMAD_VERSION
#define EAST_DATASCIENCE_NOMAD_VERSION "unknown"
#endif

namespace east_ds
{
void register_google_or_linear(PlatformRegistry *reg);
void register_google_or_linear_lex(PlatformRegistry *reg);
void register_google_or_cpsat(PlatformRegistry *reg);
void register_google_or_routing(PlatformRegistry *reg);
void register_google_or_graph(PlatformRegistry *reg);
void register_xgboost(PlatformRegistry *reg);
void register_lightgbm(PlatformRegistry *reg);
void register_gp(PlatformRegistry *reg);
void register_scipy(PlatformRegistry *reg);
void register_sklearn(PlatformRegistry *reg);
void register_pymc(PlatformRegistry *reg);
void register_mads(PlatformRegistry *reg);
void register_optuna(PlatformRegistry *reg);
void register_nn(PlatformRegistry *reg);
const std::string &nn_state();
void register_llm(PlatformRegistry *reg);
const std::string &llm_state();
} // namespace east_ds

extern "C" void east_datascience_register_google_or(PlatformRegistry *reg)
{
    east_ds::register_google_or_linear(reg);
    east_ds::register_google_or_linear_lex(reg);
    east_ds::register_google_or_cpsat(reg);
    east_ds::register_google_or_routing(reg);
    east_ds::register_google_or_graph(reg);
}

extern "C" void east_datascience_register_xgboost(PlatformRegistry *reg)
{
    east_ds::register_xgboost(reg);
}

extern "C" void east_datascience_register_lightgbm(PlatformRegistry *reg)
{
    east_ds::register_lightgbm(reg);
}

extern "C" void east_datascience_register_gp(PlatformRegistry *reg)
{
    east_ds::register_gp(reg);
}

extern "C" void east_datascience_register_scipy(PlatformRegistry *reg)
{
    east_ds::register_scipy(reg);
}

extern "C" void east_datascience_register_sklearn(PlatformRegistry *reg)
{
    east_ds::register_sklearn(reg);
}

extern "C" void east_datascience_register_pymc(PlatformRegistry *reg)
{
    east_ds::register_pymc(reg);
}

extern "C" void east_datascience_register_mads(PlatformRegistry *reg)
{
    east_ds::register_mads(reg);
}

extern "C" void east_datascience_register_optuna(PlatformRegistry *reg)
{
    east_ds::register_optuna(reg);
}

extern "C" void east_datascience_register_nn(PlatformRegistry *reg)
{
    east_ds::register_nn(reg);
}

extern "C" void east_datascience_register_llm(PlatformRegistry *reg)
{
    east_ds::register_llm(reg);
}

extern "C" void east_datascience_register_all(PlatformRegistry *reg)
{
    east_datascience_register_google_or(reg);
    east_datascience_register_xgboost(reg);
    east_datascience_register_lightgbm(reg);
    east_datascience_register_gp(reg);
    east_datascience_register_scipy(reg);
    east_datascience_register_sklearn(reg);
    east_datascience_register_pymc(reg);
    east_datascience_register_mads(reg);
    east_datascience_register_optuna(reg);
    east_datascience_register_nn(reg);
    east_datascience_register_llm(reg);
}

extern "C" const char *east_datascience_version(void)
{
    return EAST_DATASCIENCE_VERSION;
}

extern "C" const char *east_datascience_ortools_version(void)
{
    return EAST_DATASCIENCE_ORTOOLS_VERSION;
}

extern "C" const char *east_datascience_xgboost_version(void)
{
    return EAST_DATASCIENCE_XGBOOST_VERSION;
}

extern "C" const char *east_datascience_lightgbm_version(void)
{
    return EAST_DATASCIENCE_LIGHTGBM_VERSION;
}

extern "C" const char *east_datascience_nomad_version(void)
{
    return EAST_DATASCIENCE_NOMAD_VERSION;
}

extern "C" const char *east_datascience_nn_state(void)
{
    return east_ds::nn_state().c_str();
}

extern "C" const char *east_datascience_llm_state(void)
{
    return east_ds::llm_state().c_str();
}
